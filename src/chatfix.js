'use strict';
// Some servers send chat packets (for example the /say command on 1.21.4) whose chat-type id mineflayer's prismarine-chat cannot map.
// The stock library then throws "unknown chat format code" from inside a packet handler, which kills the bot's worker and restarts it in a loop.
// This wraps ChatMessage.fromNetwork so an unknown type shows the message as plain text instead of crashing. Must load before mineflayer.
const path = require('path');
function patch(modPath) {
  const real = require(modPath);
  if (real.__afkPatched) return;
  const wrapped = function (registry) {
    const CM = real(registry);
    if (!CM.__afkPatched) {
      const orig = CM.fromNetwork;
      CM.fromNetwork = function (type, params) {
        try { return orig.call(this, type, params); } catch (e) {
          const txt = (v) => { try { return v == null ? '' : (v.toString ? new CM(v).toString() : String(v)); } catch { return ''; } };
          const sender = txt(params && params.sender), content = txt(params && params.content);
          return new CM({ text: (sender ? `<${sender}> ` : '') + content });
        }
      };
      CM.__afkPatched = true;
    }
    return CM;
  };
  Object.assign(wrapped, real); wrapped.__afkPatched = true;
  require.cache[modPath].exports = wrapped;
}
try { patch(require.resolve('prismarine-chat')); } catch {}
try { patch(require.resolve('prismarine-chat', { paths: [path.dirname(require.resolve('mineflayer'))] })); } catch {}
