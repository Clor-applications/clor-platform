import React from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

export default function DocumentMarkdown({ children, components }) {
  return <Markdown skipHtml remarkPlugins={[remarkGfm]} components={components}>{children}</Markdown>;
}
