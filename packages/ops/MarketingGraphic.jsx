import React, { useRef } from 'react';

// The artwork uses only fixed, reviewed checklist content. No remote fonts,
// analytics, external images or user-edited markup enter the exported image.
export function MarketingGraphic({ graphic, filename, ready }) {
  const canvas = useRef(null);
  function paint(node) {
    canvas.current = node;
    if (!node) return;
    const ctx = node.getContext('2d');
    if (!ctx) return;
    const { name, title, steps } = graphic;
    function line(text, x, y, size, color, weight = 600, width = 900) {
      ctx.fillStyle = color;
      ctx.font = weight + ' ' + size + 'px Arial, sans-serif';
      ctx.fillText(text, x, y, width);
    }
    const background = ctx.createLinearGradient(0, 0, 1080, 1350);
    background.addColorStop(0, '#102b53');
    background.addColorStop(1, '#103c43');
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, 1080, 1350);
    const mint = '#98f1cb';
    for (let i = 0; i < 6; i++) {
      ctx.beginPath();
      ctx.arc(1000, 80, 90 + 29 * i, 0, Math.PI * 2);
      ctx.strokeStyle = '#98f1cb44';
      ctx.lineWidth = 3;
      ctx.stroke();
    }
    line(name, 82, 114, 42, mint);
    line('THREE CHECKS', 82, 284, 28, mint);
    const words = title.split(' ');
    const split = Math.ceil(words.length / 2);
    line(words.slice(0, split).join(' '), 78, 390, 90, 'white', 700);
    line(words.slice(split).join(' '), 78, 490, 90, 'white', 700);
    steps.forEach((step, i) => {
      const top = 594 + i * 178;
      ctx.fillStyle = '#ffffff24';
      ctx.fillRect(82, top, 916, 2);
      line('0' + (i + 1), 82, top + 90, 42, mint);
      const words = step.split(' ');
      let row = '';
      let y = top + 72;
      ctx.font = '500 41px Arial, sans-serif';
      for (const word of words) {
        if (ctx.measureText(row + word).width > 775) {
          line(row.trim(), 200, y, 41, 'white', 500);
          row = '';
          y += 51;
        }
        row += word + ' ';
      }
      line(row.trim(), 200, y, 41, 'white', 500);
    });
    line('Book a walkthrough', 82, 1248, 38, 'white');
    line('clor.in/demo', 746, 1248, 38, mint);
  }
  function download() {
    const a = document.createElement('a');
    a.href = canvas.current.toDataURL('image/png');
    a.download = filename + '.png';
    a.click();
  }
  return <div className="grid gap-2 justify-items-start">
    <canvas width="1080" height="1350" ref={paint} className="ai-social-preview" role="img"
      aria-label={[graphic.title, ...graphic.steps].join(' ')} />
    {ready && <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" onClick={download}>Download PNG</button>}
  </div>;
}
