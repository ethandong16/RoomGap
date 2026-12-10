import http from 'node:http';
import {readFile, realpath, stat} from 'node:fs/promises';
import {brotliCompress, gzip, constants as zlibConstants} from 'node:zlib';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const brotliAsync=promisify(brotliCompress);
const gzipAsync=promisify(gzip);
const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.js':'text/javascript; charset=utf-8','.json':'application/json; charset=utf-8','.svg':'image/svg+xml','.ttf':'font/ttf','.woff2':'font/woff2'};
const compressible=new Set(['.html','.css','.mjs','.js','.json','.svg']);

export async function startServer({port=4173,root=fileURLToPath(new URL('../dist',import.meta.url))}={}) {
  const dist=await realpath(root);
  await stat(path.join(dist,'index.html')).catch(()=>{throw Error('请先执行 node scripts/build-site.mjs');});
  const cache=new Map();

  async function loadAsset(resolved, ext, immutable) {
    const existing=cache.get(resolved);
    if(existing && immutable) return existing;
    const st=await stat(resolved);
    if(!st.isFile()) return null;
    if(existing && existing.mtimeMs===st.mtimeMs && existing.size===st.size) return existing;
    const raw=await readFile(resolved);
    const shouldCompress=compressible.has(ext) && raw.length>=256;
    const [br, gz]=shouldCompress
      ? await Promise.all([
          brotliAsync(raw,{params:{[zlibConstants.BROTLI_PARAM_QUALITY]:4}}),
          gzipAsync(raw,{level:6})
        ])
      : [null, null];
    const entry={mtimeMs:st.mtimeMs,size:st.size,raw,br,gz};
    cache.set(resolved,entry);
    return entry;
  }

  const server=http.createServer(async(req,res)=>{
    try {
      const pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
      if(pathname.includes('\\')||pathname.includes('\0')){res.writeHead(400).end();return;}
      if(!['GET','HEAD'].includes(req.method)){res.writeHead(405,{'Allow':'GET, HEAD'}).end();return;}
      if(!process.env.ROOMGAP_PREVIEW_ADMIN&&/^\/admin(?:\.(?:html|mjs|css))?$/.test(pathname)){res.writeHead(404).end();return;}
      const staticPath=pathname;
      const target=path.resolve(dist,'.'+staticPath+(staticPath.endsWith('/')?'index.html':''));
      if(!target.startsWith(dist+path.sep)){res.writeHead(404).end();return;}
      const resolved=await realpath(target);
      const ext=path.extname(resolved);
      if(!resolved.startsWith(dist+path.sep)||!mime[ext]){res.writeHead(404).end();return;}
      const immutable=pathname.startsWith('/data/')||pathname.startsWith('/fonts/');
      const entry=await loadAsset(resolved, ext, immutable);
      if(!entry){res.writeHead(404).end();return;}
      const accept=String(req.headers['accept-encoding']||'');
      let body=entry.raw;
      let encoding='';
      if(entry.br && /\bbr\b/i.test(accept)){body=entry.br;encoding='br';}
      else if(entry.gz && /\bgzip\b/i.test(accept)){body=entry.gz;encoding='gzip';}
      const headers={
        'Content-Type':mime[ext],
        'Content-Length':body.length,
        'Cache-Control':pathname.startsWith('/data/')?'public, max-age=31536000, immutable':'no-cache',
        'X-Content-Type-Options':'nosniff',
        'Referrer-Policy':'same-origin'
      };
      if(encoding){headers['Content-Encoding']=encoding;headers['Vary']='Accept-Encoding';}
      res.writeHead(200,headers);
      res.end(req.method==='HEAD'?undefined:body);
    } catch(error) {res.writeHead(error instanceof URIError?400:404,{'Content-Type':'text/plain; charset=utf-8'}).end('未找到文件');}
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'0.0.0.0',resolve);});
  return server;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const port=Number(process.env.ROOMGAP_PORT||4173);
  if(!Number.isInteger(port)||port<1||port>65535)throw Error('ROOMGAP_PORT 必须是有效端口');
  const server=await startServer({port});
  console.log(`RoomGap preview listening on http://0.0.0.0:${server.address().port}`);
}
