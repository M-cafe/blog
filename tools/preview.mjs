import {createServer} from 'node:http'
import {readFile,stat} from 'node:fs/promises'
import {extname,join,resolve} from 'node:path'

const types={html:'text/html; charset=utf-8',css:'text/css',js:'text/javascript',mjs:'text/javascript',png:'image/png',svg:'image/svg+xml',jpg:'image/jpeg',ico:'image/x-icon',webp:'image/webp',json:'application/json',woff:'font/woff',woff2:'font/woff2',ttf:'font/ttf',xml:'application/xml'}
const root=resolve('dist')
const port=Number(process.env.PORT||4173)
const fallback=await readFile(join(root,'404.html'))
createServer(async(req,res)=>{
  try{
    const url=new URL(req.url,'http://localhost')
    const u=decodeURIComponent(url.pathname)
    if(u==='/'||u==='/blog')return res.writeHead(302,{Location:'/blog/'}).end()
    if(!u.startsWith('/blog/')||u.includes('\\')||u.includes(':')||u.split('/').some(s=>s.startsWith('.')))throw Error()
    let file=join(root,u.slice(6))
    if((await stat(file)).isDirectory()){
      if(!u.endsWith('/'))return res.writeHead(301,{Location:url.pathname+'/'+url.search}).end()
      file=join(file,'index.html')
    }
    const data=await readFile(file)
    res.writeHead(200,{'Content-Type':types[extname(file).slice(1)]||'application/octet-stream','Cache-Control':'no-cache'}).end(data)
  }catch{
    res.writeHead(404,{'Content-Type':'text/html; charset=utf-8'}).end(fallback)
  }
}).listen(port,'127.0.0.1',()=>console.log('http://127.0.0.1:'+port+'/blog/'))
