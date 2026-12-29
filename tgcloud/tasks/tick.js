import { deliver } from '../lib/deliver.js';
import { tick } from '../lib/planner.js';
import { change, due } from '../lib/store.js';

// Runs every few minutes: close answers, settle ties, send reminders, retry failed messages.
export default async function () {
  for (const id of await due(Date.now())) {
    try {
      await change(id, (h) => tick(h, Date.now()));
      await deliver(id);
    } catch (e) {
      console.error('tick failed for hangout', id, e);
    }
  }
}
