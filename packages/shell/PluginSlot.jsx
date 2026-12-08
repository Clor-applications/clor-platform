import { activePluginList, appById } from './registry';
import { slotContributions } from '@platform/plugins';

/**
 * A named place on a host screen where the company's plugins may add a card
 * or a tab (@platform/plugins). The host puts `<PluginSlot app="people"
 * name="people.employee" props={{ employeeId }} />` where it wants them and
 * lists the slot in its manifest's `slots`; with no plugin there, it renders
 * nothing.
 */
export default function PluginSlot({ app, name, props = {} }) {
  const items = slotContributions(appById(app), activePluginList(), name);
  if (!items.length) return null;
  return items.map(({ plugin, component: Contribution }) => <Contribution key={plugin} {...props} />);
}
