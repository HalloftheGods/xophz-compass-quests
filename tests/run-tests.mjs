/**
 * Questbook Submodule Test Runner
 */

import { harness } from '../../xophz-compass/tests/harness/test-framework.mjs';
import './rest-permissions.test.mjs';

const results = await harness.run();
if (results.failed > 0) {
  for (const f of results.failures) {
    console.error(`FAIL ${f.suiteName} > ${f.testName}\n${f.error.split('\n').slice(0, 14).join('\n')}`);
  }
  console.error(`Questbook Tests FAILED: ${results.failed} failed, ${results.passed} passed.`);
  process.exit(1);
}
console.log(`Questbook Tests PASSED: ${results.passed} passed.`);
