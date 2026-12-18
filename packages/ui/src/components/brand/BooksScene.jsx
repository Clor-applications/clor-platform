import React from 'react';
import scene from '../../assets/books-scene.webp';
import { DashboardArt } from './DashboardArt';
import './booksScene.css';

export default function BooksScene() {
  return <div className="books-scene" aria-hidden="true"><DashboardArt src={scene} /></div>;
}
