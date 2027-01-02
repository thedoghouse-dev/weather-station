// Build a clean first-install directory. Never copy a working station tree.
import {execFileSync} from 'node:child_process';
import {mkdirSync, writeFileSync} from 'node:fs';
import {resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const tag = process.argv[2];
if(!/^v1\.0\.\d+$/.test(tag))throw Error('Supply a local release tag, e.g. v1.0.61');
const git = (...args)=>execFileSync('git',args,{cwd:here,maxBuffer:16*1024*1024});
const revision = git('rev-parse','--verify','refs/tags/'+tag+'^{commit}').toString().trim();
const blob = name=>git('cat-file','blob',revision+':MountainLodge/'+name);
const target = resolve(here, 'build', tag);
mkdirSync(dirname(target), {recursive:true});
mkdirSync(target);
mkdirSync(resolve(target, 'app/public'), {recursive:true});
for (const name of ['server.mjs','station.mjs','freeze.mjs','updates.mjs',
                    'public/index.html','public/app.js','public/style.css','public/range.png']) {
  writeFileSync(resolve(target, 'app', name), blob(name));
}
if(blob('standard/compose.yaml').includes('launcher.mjs')){
  writeFileSync(resolve(target,'app/launcher.mjs'),blob('launcher.mjs'));
}
for(const name of ['compose.yaml','install.sh','upgrade.sh'])writeFileSync(resolve(target,name),blob('standard/'+name));
if(git('ls-tree',revision,'--','wifi').length){
  mkdirSync(resolve(target,'wifi'));
  const files=['setup.py','wifi.js','wifi.css','index.html','enable.sh'];
  for(const optional of ['pairing.py','factory.py'])if(git('ls-tree',revision,'--','wifi/'+optional).length)files.push(optional);
  for(const name of files){
    writeFileSync(resolve(target,'wifi',name),blob('standard/wifi/'+name));
  }
}
writeFileSync(resolve(target,'app/build.json'),JSON.stringify({revision,version:tag.slice(1)})+'\n');
writeFileSync(resolve(target,'REVISION'), revision+'\n');
console.log(target);
