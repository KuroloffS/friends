import { EndpointError } from 'sdk';
import { deliver } from '../lib/deliver.js';
import { actions, Problem, view } from '../lib/planner.js';
import { byCode, change } from '../lib/store.js';
import { fullName } from '../lib/telegram.js';

/** The page's one call: { action, ...details }. The platform has already checked who is asking. */
export default async function (input, ctx) {
  const { user, start_param: code } = ctx.initData;
  const me = { id: user.id, name: fullName(user) };
  let found = await byCode(String(code ?? ''));
  if (!found) throw new EndpointError("This hangout doesn't exist any more.");
  if (input.action !== 'view') {
    if (!Object.hasOwn(actions, input.action)) throw new EndpointError('Unknown action.');
    try {
      found = await change(found.id, (h) => actions[input.action](h, me, input, Date.now()));
    } catch (e) {
      if (e instanceof Problem) throw new EndpointError(e.message);
      throw e;
    }
    // The change is saved. If sending fails, the timer tries again.
    await deliver(found.id).catch((e) => console.error('deliver failed', e));
  }
  return view(found.h, me, Date.now());
}
