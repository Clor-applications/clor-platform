import React from 'react';
import Drawer from '../ui/Drawer';
import { RecordPreviewPanel } from './RecordPreviewPanel';

export { RecordFacts } from './RecordPreviewPanel';

export function RecordPreview(props) {
  return <RecordPreviewPanel {...props} Drawer={Drawer} />;
}
