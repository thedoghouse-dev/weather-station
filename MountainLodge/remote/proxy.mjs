import {createServer, get} from 'node:http';

// Keep the dashboard's LAN Host check. Only forward reads to its fixed address.
createServer((req,res)=>{
  if(req.method!=='GET'||!req.url.startsWith('/')||req.url.startsWith('//')){
    res.writeHead(403).end();
    return;
  }
  const upstream=get({hostname:'10.0.0.11',port:8732,path:req.url,timeout:15000},r=>{
    res.writeHead(r.statusCode,r.headers);
    r.pipe(res);
  });
  upstream.on('timeout',()=>upstream.destroy());
  upstream.on('error',()=>{
    if(!res.headersSent)res.writeHead(502);
    res.end();
  });
  res.on('close',()=>upstream.destroy());
}).listen(8080,'127.0.0.1');
