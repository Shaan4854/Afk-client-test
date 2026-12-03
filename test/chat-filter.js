'use strict';
const assert = require('assert'); const { isPlayerChat, looksLikeCaptcha } = require('../src/captcha');
assert(!isPlayerChat('LimboFilter >> Please, solve the captcha, you have 2 attempts.'), 'LimboFilter notice must not be dropped as player chat');
assert(!isPlayerChat('[AntiBot] >> Type the code shown on the map'));
assert(isPlayerChat('<Steve> hello > world')); assert(isPlayerChat('[VIP] <Steve> hi'));
assert(looksLikeCaptcha('LimboFilter >> Please, solve the captcha, you have 2 attempts.'));
assert(looksLikeCaptcha('Please type the code displayed on the map')); assert(!looksLikeCaptcha('welcome back'));
assert(looksLikeCaptcha('LimboFilter >> You have exceeded the maximum Bot-Filter check time. Please, rejoin the server.'));
console.log('[PASS] chat-filter: LimboFilter notices reach the captcha logic');
