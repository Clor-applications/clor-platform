import { switchState } from '../platformSwitches.js';
import { DraftError } from './support.js';

export async function requireEnabled() {
  const setting = await switchState('opsCopilots');
  if (!setting.open || !setting.updatedAt) throw new DraftError(403, 'Internal Ops assistants are off.');
  return setting.updatedAt.toISOString();
}
