/**
 * #8094: questbook/v1 must not be public. Runs against the live local WordPress (wp eval in the
 * u-wordpress container). Every registered handler's permission callback is checked, so a new
 * route cannot ship open by accident; writes are never dispatched here. Fixed-path GETs are also
 * dispatched, and only their status is kept: no contact data leaves the container.
 * Creates throwaway users and contacts and deletes them after.
 */

import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, it, assert, harness } from '../../xophz-compass/tests/harness/test-framework.mjs';

function runWp(code) {
  const res = spawnSync('docker', ['exec', 'u-wordpress', 'wp', '--allow-root', 'eval', code], { encoding: 'utf8', timeout: 90000 });
  if (res.status !== 0) throw new Error(`wp eval failed: ${res.stderr || res.stdout}`);
  const line = res.stdout.split('\n').reverse().find((l) => l.startsWith('JSON:'));
  if (!line) throw new Error('wp eval printed no JSON line');
  return JSON.parse(line.slice(5));
}

const out = runWp(`
  global $wpdb;
  $contacts = $wpdb->prefix . 'xophz_qb_contacts';
  $logs = $wpdb->prefix . 'xophz_qb_logs';
  $mk = function ( $n, $role ) { $u = 'x8094_' . $n . '_' . wp_rand(); return wp_insert_user( array( 'user_login' => $u, 'user_email' => $u . '@example.test', 'user_pass' => wp_generate_password(), 'role' => $role ) ); };
  $sub = $mk( 'sub', 'subscriber' ); $other = $mk( 'other', 'subscriber' ); $admin = $mk( 'admin', 'administrator' );
  $who = array( 'anon' => 0, 'subscriber' => $sub, 'admin' => $admin );
  $res = array( 'permissions' => array(), 'gets' => array() );

  foreach ( rest_get_server()->get_routes( 'questbook/v1' ) as $path => $handlers ) {
    if ( '/questbook/v1' === $path ) { continue; }
    foreach ( $handlers as $h ) {
      $method = implode( '|', array_keys( $h['methods'] ) );
      foreach ( $who as $name => $uid ) {
        wp_set_current_user( $uid );
        $v = call_user_func( $h['permission_callback'], new WP_REST_Request( strtok( $method, '|' ), $path ) );
        $res['permissions'][ $method . ' ' . $path ][ $name ] = is_wp_error( $v ) ? $v->get_error_data()['status'] : ( $v ? 200 : rest_authorization_required_code() );
      }
      if ( isset( $h['methods']['GET'] ) && false === strpos( $path, '(' ) ) {
        foreach ( $who as $name => $uid ) {
          wp_set_current_user( $uid );
          $res['gets'][ $path ][ $name ] = rest_do_request( new WP_REST_Request( 'GET', $path ) )->get_status();
        }
      }
    }
  }

  $wpdb->update( $contacts, array( 'meta_data' => wp_json_encode( array( 'notes' => 'x8094 staff only' ) ) ), array( 'wp_user_id' => $sub ) );
  $other_contact = (int) $wpdb->get_var( $wpdb->prepare( "SELECT id FROM $contacts WHERE wp_user_id = %d", $other ) );
  wp_set_current_user( $sub );
  foreach ( array( '/questbook/v1/me', '/questbook/v1/me/client-data' ) as $path ) {
    $r = new WP_REST_Request( 'GET', $path );
    $r->set_query_params( array( 'id' => $other_contact ) );
    $d = rest_do_request( $r )->get_data();
    $res['me'][ $path ] = array( 'own' => (int) ( $d['contact']['user_id'] ?? 0 ) === $sub, 'leaks_notes' => false !== strpos( wp_json_encode( $d ), 'staff only' ) );
  }
  $r = new WP_REST_Request( 'PUT', '/questbook/v1/me' );
  $r->set_query_params( array( 'id' => $other_contact, 'quest_id' => 1 ) );
  $res['me_write'] = rest_do_request( $r )->get_data()['code'] ?? '';

  wp_set_current_user( 0 );
  $phone = '+1555' . wp_rand( 1000000, 9999999 );
  $email = 'x8094_' . wp_rand() . '@example.test';
  $secret = '';
  add_filter( 'pre_option_compass_twilio_auth_token', function () use ( &$secret ) { return $secret; } );
  add_filter( 'pre_option_questbook_email_webhook_secret', function () use ( &$secret ) { return $secret; } );
  $sms = function ( $sig ) use ( $phone ) {
    $r = new WP_REST_Request( 'POST', '/questbook/v1/webhooks/twilio' );
    $r->set_body_params( array( 'From' => $phone, 'Body' => 'x8094' ) );
    if ( null !== $sig ) { $r->set_header( 'X-Twilio-Signature', $sig ); }
    return rest_do_request( $r )->get_status();
  };
  $sign = function ( $url, $key, $body = 'x8094' ) use ( $phone ) { return base64_encode( hash_hmac( 'sha1', $url . 'Body' . $body . 'From' . $phone, $key, true ) ); };
  $mail = function ( $header, $query = null ) use ( $email ) {
    $r = new WP_REST_Request( 'POST', '/questbook/v1/webhooks/email' );
    $r->set_body_params( array( 'from' => $email, 'text' => 'x8094' ) );
    if ( null !== $header ) { $r->set_header( 'X-Questbook-Webhook-Secret', $header ); }
    if ( null !== $query ) { $r->set_query_params( array( 'secret' => $query ) ); }
    return rest_do_request( $r )->get_status();
  };
  $url = rest_url( 'questbook/v1/webhooks/twilio' );
  $res['unset'] = array( 'sms' => $sms( null ), 'mail' => $mail( null ) );
  $secret = 'x8094-test-secret';
  $_SERVER['HTTP_HOST'] = 'proxy.example.test';
  $_SERVER['REQUEST_URI'] = '/wp-json/questbook/v1/webhooks/twilio?a=1';
  $res['sms'] = array(
    'missing' => $sms( null ), 'wrong_key' => $sms( $sign( $url, 'nope' ) ), 'other_body' => $sms( $sign( $url, $secret, 'changed' ) ),
    'signed' => $sms( $sign( $url, $secret ) ),
    'signed_public_url' => $sms( $sign( 'https://proxy.example.test/wp-json/questbook/v1/webhooks/twilio?a=1', $secret ) ),
  );
  $res['mail'] = array( 'missing' => $mail( null ), 'wrong' => $mail( 'nope' ), 'header' => $mail( $secret ), 'query' => $mail( null, $secret ) );
  $res['connector'] = wp_is_connector_registered( 'questbook_email_webhook_secret' );

  $ids = $wpdb->get_col( $wpdb->prepare( "SELECT id FROM $contacts WHERE phone = %s OR email = %s OR wp_user_id IN (%d, %d, %d)", $phone, $email, $sub, $other, $admin ) );
  foreach ( $ids as $id ) { $wpdb->delete( $logs, array( 'contact_id' => $id ) ); $wpdb->delete( $contacts, array( 'id' => $id ) ); }
  require_once ABSPATH . 'wp-admin/includes/user.php';
  foreach ( array( $sub, $other, $admin ) as $u ) { wp_delete_user( $u ); }
  echo "\\nJSON:" . wp_json_encode( $res ) . "\\n";`);

const isWebhook = (route) => route.includes('/webhooks/');
const isOwnRecord = (route) => /\/me(\/|$)/.test(route);
const crm = Object.entries(out.permissions).filter(([route]) => !isWebhook(route) && !isOwnRecord(route));
const wrong = (who, status) => crm.filter(([, got]) => got[who] !== status).map(([route]) => route);

describe('Questbook CRM routes', () => {
  it('covers the whole namespace', () => assert.ok(crm.length >= 50, `only ${crm.length} CRM handlers found`));
  it('refuses signed-out callers with 401', () => assert.deepStrictEqual(wrong('anon', 401), []));
  it('refuses subscribers with 403', () => assert.deepStrictEqual(wrong('subscriber', 403), []));
  it('allows administrators', () => assert.deepStrictEqual(wrong('admin', 200), []));
  it('answers dispatched reads the same way', () => {
    const reads = Object.entries(out.gets).filter(([path]) => !isOwnRecord(path));
    assert.ok(reads.length >= 10);
    for (const [path, got] of reads) assert.deepStrictEqual(got, { anon: 401, subscriber: 403, admin: 200 }, path);
  });
  it('keeps the quest progress write on its CRM route', () => {
    assert.ok(crm.some(([route]) => route.includes('/contacts/(?P<id>\\d+)/quests/(?P<quest_id>\\d+)')));
  });
});

describe('Questbook own record', () => {
  for (const path of ['/questbook/v1/me', '/questbook/v1/me/client-data']) {
    it(`${path} needs sign-in and returns only the caller's record`, () => {
      assert.deepStrictEqual(out.gets[path], { anon: 401, subscriber: 200, admin: 200 });
      assert.deepStrictEqual(out.me[path], { own: true, leaks_notes: false });
    });
  }
  it('has no write that takes a contact id', () => assert.strictEqual(out.me_write, 'rest_no_route'));
});

describe('Questbook webhooks', () => {
  it('keep working until a secret is configured', () => assert.deepStrictEqual(out.unset, { sms: 200, mail: 200 }));
  it('require a valid Twilio signature once the auth token is set', () => {
    assert.deepStrictEqual(out.sms, { missing: 401, wrong_key: 401, other_body: 401, signed: 200, signed_public_url: 200 });
  });
  it('require the email secret once it is set', () => {
    assert.deepStrictEqual(out.mail, { missing: 401, wrong: 401, header: 200, query: 200 });
  });
  it('register the email secret as a connector', () => assert.strictEqual(out.connector, true));
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const results = await harness.run();
  for (const f of results.failures) console.error(`FAIL ${f.suiteName} > ${f.testName}\n${f.error.split('\n').slice(0, 14).join('\n')}`);
  console.log(`${results.passed} passed, ${results.failed} failed`);
  process.exit(results.failed ? 1 : 0);
}
