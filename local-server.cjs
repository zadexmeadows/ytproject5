const fs = require('node:fs'), path = require('node:path'), net = require('node:net')
const {spawn,execFileSync} = require('node:child_process')
process.chdir(__dirname)
process.loadEnvFile()
const local = p => path.resolve('.local',p)
const pg = name => local('node_modules/@embedded-postgres/windows-x64/native/bin/'+name+'.exe')
const db = local('pgdata'), cache = local('redis-data'), node = process.execPath
const config = path.join(cache,'redis.conf')
const live = new Map(), sleep = ms=>new Promise(r=>setTimeout(r,ms))
let stopping = false
const lock = net.createServer(s=>s.destroy())
lock.on('error',()=>process.exit(1))
lock.listen(55433,'127.0.0.1',()=>main().catch(e=>{console.error(e.message);stop()}))
function stop(){
  if(stopping)return
  stopping=true
  for(const [name,c] of [...live].reverse()){
    try{
      if(name==='postgres') execFileSync(pg('pg_ctl'),['stop','-D',db,'-m','fast'],{windowsHide:true})
      else execFileSync('taskkill.exe',['/PID',String(c.pid),'/T','/F'],{windowsHide:true})
    }catch{console.warn('Check '+name)}
  }
  process.exit()
}
function run(name,exe,args,cwd=__dirname,extra={},once=false){
  const fd=fs.openSync(local(name+'.log'),'a')
  const options={cwd,env:{...process.env,...extra},windowsHide:true,stdio:['ignore',fd,fd]}
  try{
    if(once)return execFileSync(exe,args,options)
    const c=spawn(exe,args,options)
    live.set(name,c)
    c.on('error',e=>console.error(name,e.message))
    c.once('close',code=>{
      live.delete(name)
      console.log(new Date(),name,code)
      if(!stopping)setTimeout(()=>run(name,exe,args,cwd,extra),5000)
    })
  }finally{fs.closeSync(fd)}
}
async function wait(port){
  for(let i=0;i<60;i++){
    if(await new Promise(r=>{
      const s=net.connect(port,'127.0.0.1',()=>{s.destroy();r(true)})
      s.on('error',()=>r(false))
    }))return
    await sleep(500)
  }
  throw Error('Startup timeout '+port)
}
async function main(){
  fs.rmSync(local('stop'),{force:true})
  fs.mkdirSync(cache,{recursive:true})
  fs.mkdirSync(local('exports'),{recursive:true})
  if(!fs.existsSync(config))fs.writeFileSync(config,[
    'bind 127.0.0.1','port 56379','appendonly yes','appendfsync always',
    'maxmemory 512mb','maxmemory-policy noeviction','save ""',
    'requirepass '+require('node:crypto').randomBytes(32).toString('hex'),''].join('\n'))
  const pass=fs.readFileSync(config,'utf8').match(/requirepass (\w+)/)[1]
  const env=process.env
  Object.assign(env,{DATABASE_URL:'postgresql://ytbot:'+encodeURIComponent(env.POSTGRES_PASSWORD)+'@127.0.0.1:55432/postgres?schema=public&connection_limit=8',
    REDIS_URL:'redis://:'+pass+'@127.0.0.1:56379',NODE_ENV:'production',PORT:'4000',
    YT_BIND_HOST:'127.0.0.1',WEB_ORIGIN:'http://localhost:3000',INTERNAL_API_URL:'http://127.0.0.1:4000',
    YT_CHROME:'C:/Program Files/Google/Chrome/Application/chrome.exe',EXPORT_DIR:local('exports'),INIT_CWD:__dirname})
  if(!fs.existsSync(path.join(db,'PG_VERSION'))){
    const tmp=local('init.pw')
    fs.writeFileSync(tmp,env.POSTGRES_PASSWORD+'\n')
    try{run('init',pg('initdb'),['-D',db,'-U','ytbot','-A','scram-sha-256','--pwfile='+tmp,'--encoding=UTF8','--locale=C'],__dirname,{},true)}
    finally{fs.rmSync(tmp)}
  }
  setInterval(()=>{if(fs.existsSync(local('stop')))stop()},1000)
  process.on('SIGINT',stop)
  run('postgres',pg('postgres'),['-D',db,'-h','127.0.0.1','-p','55432'])
  run('redis',local('redis/Redis-8.12.2-Windows-x64-cygwin/redis-server.exe'),['redis.conf'],cache)
  await Promise.all([wait(55432),wait(56379)])
  run('migration',node,['node_modules/prisma/build/index.js','migrate','deploy','--schema','packages/db/prisma/schema.prisma'],__dirname,{},true)
  run('seed',node,['--import','tsx','packages/db/src/seed.ts'],__dirname,{},true)
  if(!fs.existsSync(local('login.txt')))fs.writeFileSync(local('login.txt'),[env.WEB_ORIGIN,env.SEED_ADMIN_EMAIL,env.SEED_ADMIN_PASSWORD].join('\r\n'))
  delete env.SEED_ADMIN_PASSWORD
  run('api',node,['--import','tsx','apps/api/src/server.ts'],__dirname,{NODE_ENV:'development'})
  run('worker',node,['--import','tsx','apps/worker/src/index.ts'])
  run('exports',node,['--import','tsx','apps/worker/src/exports.ts'])
  run('web',node,['node_modules/next/dist/bin/next','start','apps/web','-H','127.0.0.1','-p','3000'])
}
