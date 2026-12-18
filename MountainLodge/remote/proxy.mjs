import {createServer, request} from 'node:http';

// Only reads and the dashboard's explicit confirmation can cross this proxy.
createServer((req,res)=>{
  const target=req.headers['x-station-install'];
  const install=req.method==='POST'&&req.url==='/api/install'&&/^[a-f0-9]{40}$/.test(target)
    &&req.headers['sec-fetch-site']!=='cross-site';
  if((req.method!=='GET'&&!install)||!req.url.startsWith('/')||req.url.startsWith('//')){
    res.writeHead(403).end();
    return;
  }
  const upstream=request({hostname:'10.0.0.11',port:8732,path:req.url,method:req.method,
    headers:install?{'X-Station-Install':target}:{},timeout:install?65000:15000},r=>{
    res.writeHead(r.statusCode,r.headers);
    r.pipe(res);
  });
  upstream.on('timeout',()=>upstream.destroy());
  upstream.on('error',()=>{
    if(!res.headersSent)res.writeHead(502);
    res.end();
  });
  res.on('close',()=>upstream.destroy());
  upstream.end();
}).listen(8080,'127.0.0.1');
