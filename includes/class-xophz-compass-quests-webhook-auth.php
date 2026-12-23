<?php
/**
 * Verifies that inbound Questbook webhooks come from the configured provider.
 *
 * Each check is enforced as soon as its credential is saved in Settings -> Connectors. Until then
 * deliveries are still accepted, so an existing integration keeps working, and each one is logged.
 *
 * @package    Xophz_Compass_Quests
 * @subpackage Xophz_Compass_Quests/includes
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Xophz_Compass_Quests_Webhook_Auth {

	const EMAIL_SECRET_CONNECTOR = 'questbook_email_webhook_secret';

	/**
	 * Permission callback: X-Twilio-Signature, checked with the Twilio Auth Token connector.
	 *
	 * @return true|WP_Error
	 */
	public static function check_twilio( WP_REST_Request $request ) {
		$token = Xophz_Compass_Connector_Key::get( 'twilio_auth_token' );
		if ( '' === $token ) {
			return self::accept_unverified( 'twilio' );
		}

		$provided = (string) $request->get_header( 'x_twilio_signature' );
		$payload  = self::twilio_payload( $request->get_body_params() );

		foreach ( self::public_urls( $request ) as $url ) {
			$expected = base64_encode( hash_hmac( 'sha1', $url . $payload, $token, true ) );
			if ( hash_equals( $expected, $provided ) ) {
				return true;
			}
		}

		return self::refuse();
	}

	/**
	 * Permission callback: shared secret in the X-Questbook-Webhook-Secret header, or in the
	 * `secret` query parameter for providers that cannot send custom headers.
	 *
	 * @return true|WP_Error
	 */
	public static function check_email( WP_REST_Request $request ) {
		$secret = Xophz_Compass_Connector_Key::get( self::EMAIL_SECRET_CONNECTOR );
		if ( '' === $secret ) {
			return self::accept_unverified( 'email' );
		}

		$query    = $request->get_query_params()['secret'] ?? '';
		$provided = $request->get_header( 'x_questbook_webhook_secret' ) ?? $query;

		return is_string( $provided ) && hash_equals( $secret, $provided ) ? true : self::refuse();
	}

	/** Twilio signs the URL followed by every POST field, sorted by name, as name then value. */
	private static function twilio_payload( array $params ): string {
		ksort( $params, SORT_STRING );
		$payload = '';
		foreach ( $params as $name => $value ) {
			$payload .= is_scalar( $value ) ? $name . $value : '';
		}
		return $payload;
	}

	/**
	 * URLs Twilio may have signed. TLS often ends at a proxy, so the scheme PHP sees is not
	 * reliable. A forged Host header gains nothing: the signature still needs the token.
	 *
	 * @return string[]
	 */
	private static function public_urls( WP_REST_Request $request ): array {
		$urls = array( rest_url( ltrim( $request->get_route(), '/' ) ) );
		$host = (string) wp_unslash( $_SERVER['HTTP_HOST'] ?? '' );
		$uri  = (string) wp_unslash( $_SERVER['REQUEST_URI'] ?? '' );
		if ( '' !== $host && '' !== $uri ) {
			$urls[] = 'https://' . $host . $uri;
			$urls[] = 'http://' . $host . $uri;
		}
		return $urls;
	}

	private static function accept_unverified( string $provider ): bool {
		error_log( "Questbook: accepted an unverified {$provider} webhook. Set its credential in Settings > Connectors to require verification." );
		return true;
	}

	private static function refuse(): WP_Error {
		return new WP_Error( 'questbook_webhook_unverified', 'Webhook signature or secret is missing or invalid.', array( 'status' => 401 ) );
	}
}
