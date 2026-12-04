// capPass phrase battery: real anti-bot pass messages must pass, prompts and failures must not.
// Regression: the a4de7ef tightening dropped "successfully passed the bot-filter check"
// (LimboFilter), so sonarPassed stayed false and the bot PARKED after Velocity's post-captcha
// switch kick instead of rejoining in 2 s (CI limbofilter-* runs 47424707988 / 47425288469).
const { captchaPassed } = require('../src/captcha');
const PASS = [
  'LimboFilter >> Successfully passed the Bot-Filter check.',
  'Captcha passed. Welcome!',
  'Captcha solved!',
  'Captcha completed successfully.',
  'Successfully verified!',
  'You are verified!',
  'You have been verified.',
  'Verification complete',
  'Verification passed.',
  'Passed the check!',
  'You passed the verification.',
  'Passed the captcha!',
  'The answer is correct, well done!',
];
const BLOCK = [
  'LimboFilter >> Please, solve the captcha, you have 2 attempts.',
  'Type the correct answer',
  'Enter the correct code',
  'Wrong captcha, try again',
  'You have not passed the check',
  "You haven't passed the check",
  'Captcha failed. Please rejoin.',
  'Incorrect answer',
  'Invalid captcha',
];
let bad = 0;
for (const p of PASS) if (!captchaPassed(p)) { console.error('[FAIL] should pass: ' + p); bad++; }
for (const b of BLOCK) if (captchaPassed(b)) { console.error('[FAIL] should block: ' + b); bad++; }
if (bad) { console.error(`[FAIL] cappass-phrases: ${bad} wrong`); process.exit(1); }
console.log(`[PASS] cappass-phrases: ${PASS.length} pass messages accepted, ${BLOCK.length} prompts/failures blocked (incl. LimboFilter's "Successfully passed the Bot-Filter check.")`);
