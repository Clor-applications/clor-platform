import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, Menu, Search, X } from 'lucide-react';
import { NAV, SITE, demoFor, firmDemoUrl, signInFor, signUpFor, availableProductForPath } from '../site.js';
import { useProducts } from '../catalogue.js';
import { Link, usePath } from '../router.jsx';
import { Logo } from './Brand.jsx';

import { GUIDE_GROUPS } from '../guides.js';

const guides = GUIDE_GROUPS.flatMap(group => group.guides.map(guide => ({
  href: '/resources/' + guide.slug, name: guide.title, line: guide.text,
})));

export default function Nav() {
  const [open, setOpen] = useState(false);
  const [panel, setPanel] = useState('');
  const [query, setQuery] = useState('');
  const header = useRef(null);
  const toggle = useRef(null);
  const trigger = useRef(null);
  const path = usePath();
  const products = useProducts();
  const product = availableProductForPath(products, path);
  const demoUrl = product ? demoFor(product.slug) : path === '/solutions/accounting-firms' ? firmDemoUrl : SITE.demoUrl;
  const groups = {
    Solutions: [{href:'/products/books', name:'Small businesses', line:'Manage billing, stock and customer balances.'}, ...NAV.solutions],
    Products: [...products.map(p => ({href:'/products/'+p.slug, name:p.name, line:p.status === 'soon' ? 'Coming soon · '+p.line : p.line})), {href:'/products', name:'All products'}],
    Resources: [...NAV.resources, ...NAV.company],
  };
  const index = [...new Map([...Object.values(groups).flat(), ...guides, {name:'Pricing',href:'/pricing'}, {name:'Request a demo',href:demoUrl}].map(item => [item.href,item])).values()];
  const matches = index.filter(item => (item.name+' '+(item.line || '')).toLowerCase().includes(query.trim().toLowerCase()));
  function close() { setOpen(false); setPanel(''); setQuery(''); }
  useEffect(() => {
    function outside(event) { if (!header.current?.contains(event.target)) close(); }
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, []);
  const current = href => href.split('?')[0] === path ? 'page' : undefined;
  function control(name, icon) {
    const active = name === 'Products' ? path.startsWith('/products')
      : name === 'Solutions' ? path.startsWith('/solutions/')
      : name === 'Resources' && (path.startsWith('/resources/') || groups.Resources.some(item => current(item.href)));
    return <button type="button" className="mast-control" data-current={active || undefined} aria-expanded={panel === name} aria-controls={panel === name ? 'mast-panel' : undefined} onClick={e => {
      trigger.current = e.currentTarget; setPanel(panel === name ? '' : name); setQuery('');
    }}>{icon}{name}{!icon && <ChevronDown size={14}/>}</button>;
  }
  return <header className="mast" ref={header} onBlur={e => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) close(); }} onKeyDown={e => {
    if (e.key !== 'Escape') return;
    if (panel) { setPanel(''); trigger.current?.focus(); }
    else if (open) { close(); toggle.current?.focus(); }
  }}>
    <Logo height={25} light/>
    <button className="mast-toggle" ref={toggle} aria-expanded={open} aria-controls="mast-links" aria-label={open ? 'Close menu':'Open menu'} onClick={() => {setOpen(!open);setPanel('');}}>{open ? <X/>:<Menu/>}</button>
    <nav aria-label="Main navigation" id="mast-links" data-open={open}>
      <Link href="/" aria-current={current("/")} onClick={close}>Overview</Link>
      {['Solutions','Products','Pricing','Resources','Search'].map(name => name === 'Pricing' ? <Link key={name} href="/pricing" aria-current={current("/pricing")} onClick={close}>Pricing</Link> :
        <div key={name} className={'mast-group'+(name === 'Search'?' mast-search':'')}>
          {control(name, name === 'Search' && <Search size={16}/>)}
          {panel === name && <div className="mast-panel" id="mast-panel">
            {name === 'Search' && <input autoFocus type="search" aria-label="Search CLOR pages" placeholder="Search products and guides" value={query} onChange={e=>setQuery(e.target.value)}/>}
            {(name === 'Search' ? matches : groups[name]).map(item => <Link key={item.href} href={item.href} aria-current={current(item.href)} onClick={close}><strong>{item.name}</strong>{item.line && <small>{item.line}</small>}</Link>)}
            {name === 'Search' && !matches.length && <p>No matching pages. Try Books or payroll.</p>}
          </div>}
        </div>)}
      <a href={'mailto:'+SITE.supportEmail}>Support</a>
      <a href={signInFor(product?.slug)}>Sign in</a>
      <Link href={demoUrl} aria-current={current(demoUrl)} onClick={close}>Request a demo</Link>
      <a className="mast-signup" href={signUpFor(product?.slug)}>Sign up</a>
    </nav>
  </header>;
}
