import React from 'react';
import empty from '../../assets/empty-scene.webp';
import filtered from '../../assets/search-scene.webp';
import error from '../../assets/error-scene.webp';
import './list-feedback.css';

const artwork = { empty, filtered, error };

/** The words and recovery controls carry the meaning, even before the picture loads. */
export function FeedbackArt({ kind = 'empty' }) {
  return <img className="ui-feedback-art" width="560" height="400" src={artwork[kind]} decoding="async" alt="" draggable="false" />;
}
