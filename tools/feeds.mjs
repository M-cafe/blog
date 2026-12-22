import {base,esc} from './content.mjs'
import {writeFileSync} from 'node:fs'

export function feeds(posts, config){
  const root=base+'/blog/'
  const title=config.site.name
  const file=(name,s)=>writeFileSync('dist/'+name,s+'\n')
  const xml='<?xml version="1.0" encoding="utf-8"?>\n'
  const updated=posts.map(p=>p.updated).sort().at(-1)
  file('atom.xml',xml+`<feed xmlns="http://www.w3.org/2005/Atom"><title>${title}</title>
<id>${root}</id><link href="${root}"/><link rel="self" href="${root}atom.xml"/>
<author><name>helo</name></author><updated>${updated}</updated>
${posts.map(p=>`<entry><title>${esc(p.title)}</title><id>${p.canonical}</id><link href="${p.canonical}"/>
<published>${p.published}</published><updated>${p.updated}</updated><summary>${esc(p.excerpt)}</summary></entry>`).join('\n')}
</feed>`)
  file('rss.xml',xml+`<rss version="2.0"><channel><title>${title}</title><link>${root}</link><description>${esc(config.site.tagline)}</description>
${posts.map(p=>`<item><title>${esc(p.title)}</title><link>${p.canonical}</link><guid>${p.canonical}</guid>
<pubDate>${new Date(p.published).toUTCString()}</pubDate><description>${esc(p.excerpt)}</description></item>`).join('\n')}
</channel></rss>`)
  file('feed.json',JSON.stringify({version:'https://jsonfeed.org/version/1.1',title,home_page_url:root,feed_url:root+'feed.json',
    items:posts.map(p=>({id:p.canonical,url:p.canonical,title:p.title,date_published:p.published,date_modified:p.updated,content_text:p.excerpt,tags:p.tags}))}))
  file('search.json',JSON.stringify(posts.map(({title,date,category,tags,text,url})=>({title,date,category,tags,text,url}))))
}
