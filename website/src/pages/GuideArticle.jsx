import React from 'react';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { Link } from '../router.jsx';

// The app and website publish the same checked-in setup instructions.
const documents = import.meta.glob('../../../public/docs/*.html', {
  eager: true, query: '?raw', import: 'default',
});

export default function GuideArticle({ guide, group }) {
  const document = documents['../../../public/docs/' + guide.slug + '.html'];
  const start = document.indexOf('<h1>');
  const end = document.indexOf('<footer>', start);
  if (start < 0 || end < 0) throw new Error('Missing guide content for ' + guide.slug);
  const sections = [];
  const article = document.slice(start, end).replace(/href="\/docs\/([\w-]+)\.html"/g,
    (_, slug) => 'href="/resources' + (slug === 'index' ? '' : '/' + slug) + '"').replace(/<h2>([^<]+)<\/h2>/g, (_, title) => {
      const id = 'section-' + (sections.length + 1);
      sections.push({id,title});
      return '<h2 id="' + id + '">' + title + '</h2>';
    });
  return <section className="guide-reader" data-guide={guide.slug}>
    <Link className="guide-back" href="/resources"><ArrowLeft size={16}/> All setup guides</Link>
    <div className="guide-reader-grid">
      <article dangerouslySetInnerHTML={{__html: article}}/>
      <aside>{sections.length > 0 && <nav aria-label="On this page"><h2>On this page</h2>{sections.map(({id,title})=><a key={id} href={'#'+id}>{title}</a>)}</nav>}<h2>{group.title}</h2>{group.guides.map(item =>
        <Link key={item.slug} href={'/resources/'+item.slug} aria-current={item.slug===guide.slug?'page':undefined}>{item.title}</Link>
      )}<Link href="/integrations">Explore integrations <ArrowRight size={15}/></Link></aside>
    </div>
  </section>;
}
