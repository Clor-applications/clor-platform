import React from 'react';
import { DashboardArt } from './DashboardArt';
import { PageHeader } from '../ui/Primitives';
import './sceneHeader.css';

export default function SceneHeader({ scene, ...props }) {
  return (
    <div className="ui-scene-header" data-scene={props.entity}>
      <PageHeader {...props} />
      <DashboardArt src={scene} />
    </div>
  );
}
