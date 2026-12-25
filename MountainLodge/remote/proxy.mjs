import {createServer, request} from 'node:http';

// Forward only reads, confirmed installs and explicit photo operations.
createServer((req,res)=>{
  const target=req.headers['x-station-install'];
  const install=req.method==='POST'&&req.url==='/api/install'&&/^[a-f0-9]{40}$/.test(target)
    &&req.headers['sec-fetch-site']!=='cross-site';
  const length=Number(req.headers['content-length']);
  const upload=req.method==='POST'&&req.url==='/api/photos'&&req.headers['content-type']==='image/jpeg'
    &&length>0&&length<=6*1024*1024;
  const remove=req.method==='DELETE'&&/^\/api\/photos\/[a-f0-9-]{36}$/.test(req.url);
  const photo=(upload||remove)&&req.headers['x-station-photo']==='1'&&req.headers['sec-fetch-site']!=='cross-site';
  if((req.method!=='GET'&&!install&&!photo)||!req.url.startsWith('/')||req.url.startsWith('//')){
    res.writeHead(403).end();
    return;
  }
  const headers=install?{'X-Station-Install':target}:{};
  if(photo)headers['X-Station-Photo']='1';
  if(upload)Object.assign(headers,{'Content-Type':'image/jpeg','Content-Length':length});
  if(req.headers['sec-fetch-site'])headers['Sec-Fetch-Site']=req.headers['sec-fetch-site'];
  const upstream=request({hostname:process.env.STATION_HOST||'10.0.0.11',port:Number(process.env.STATION_PORT||8732),path:req.url,method:req.method,
    headers,timeout:install||upload?65000:15000},r=>{
    res.writeHead(r.statusCode,r.headers);
    r.pipe(res);
  });
  upstream.on('timeout',()=>upstream.destroy());
  upstream.on('error',()=>{
    if(!res.headersSent)res.writeHead(502);
    res.end();
  });
  res.on('close',()=>upstream.destroy());
  if(upload)req.pipe(upstream);
  else upstream.end();
}).listen(Number(process.env.PROXY_PORT||8080),'127.0.0.1');
