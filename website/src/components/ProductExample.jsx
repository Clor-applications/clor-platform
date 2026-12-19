import React, { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { workStories } from './MotionGraphics.jsx';
import { steps } from './productExamples.js';
import '../styles/product-example.css';

export default function ProductExample({ slug }) {
  const [active, setActive] = useState(0);
  return (
    <div className="product-example" data-product={slug} role="group" aria-label="Example workflow">
      <img src={`/art/scenes/${slug}-scene.webp`} width="560" height="400" alt="" />
      <div className="product-example-steps">
        {workStories[slug].steps.map(({ label, icon: Icon, detail }, index) => {
          const open = active === index;
          const id = `${slug}-step-${index}`;
          return <div key={label}>
            <button type="button" aria-controls={id} aria-expanded={open} onClick={() => setActive(open ? null : index)}>
              <Icon size={19} aria-hidden="true" /><span>{label}</span>
              {detail && <strong>{detail}</strong>}
              <ChevronDown size={16} aria-hidden="true" />
            </button>
            <p id={id} hidden={!open}>{steps[slug][index]}</p>
          </div>;
        })}
      </div>
    </div>
  );
}
