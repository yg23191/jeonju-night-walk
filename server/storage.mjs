import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import pg from 'pg'

// One repository keeps report rules independent of local SQLite or hosted PostgreSQL.
function schema(postgres) {
  const strict=postgres?'':' STRICT', real=postgres?'DOUBLE PRECISION':'REAL'
  const prefix=postgres?'night_walk.':''
  return `${postgres?'CREATE SCHEMA IF NOT EXISTS night_walk;':''}
    CREATE TABLE IF NOT EXISTS ${prefix}reports (submission_id TEXT PRIMARY KEY,cell TEXT NOT NULL,lng ${real} NOT NULL,lat ${real} NOT NULL)${strict};
    CREATE INDEX IF NOT EXISTS reports_by_cell ON ${prefix}reports(cell);
    CREATE TABLE IF NOT EXISTS ${prefix}segment_reports (id TEXT PRIMARY KEY,client TEXT NOT NULL,reason TEXT NOT NULL,parts TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,deleted INTEGER NOT NULL DEFAULT 0)${strict};
    CREATE INDEX IF NOT EXISTS segment_report_period ON ${prefix}segment_reports(created_at);
    CREATE INDEX IF NOT EXISTS segment_report_client ON ${prefix}segment_reports(client);
    CREATE TABLE IF NOT EXISTS ${prefix}segment_reviews (unit_id TEXT PRIMARY KEY,content TEXT NOT NULL)${strict};
    CREATE TABLE IF NOT EXISTS ${prefix}segment_audit (id ${postgres?'BIGSERIAL':'INTEGER'} PRIMARY KEY,kind TEXT NOT NULL,target TEXT NOT NULL,actor TEXT NOT NULL,at TEXT NOT NULL,content TEXT NOT NULL)${strict};`
}
function repository(adapter,postgres=false) {
  const table=name=>(postgres?'night_walk.':'')+name
  const query=(sql,values=[])=>adapter.query(sql,values)
  return {
    kind:postgres?'postgres':'sqlite',
    health:()=>query('SELECT 1'),
    close:()=>adapter.close(),
    transaction:work=>adapter.transaction(tx=>work(repository(tx,postgres))),
    lock:key=>postgres?query('SELECT pg_advisory_xact_lock(hashtext(?))',[key]):Promise.resolve(),
    addPoint:(id,cell,point)=>query(`INSERT INTO ${table('reports')} VALUES(?,?,?,?) ON CONFLICT(submission_id) DO NOTHING`,[id,cell,...point]),
    point:async id=>(await query(`SELECT cell FROM ${table('reports')} WHERE submission_id=?`,[id])).rows[0],
    pointCount:async cell=>Number((await query(`SELECT count(*) AS count FROM ${table('reports')} WHERE cell=?`,[cell])).rows[0].count),
    points:async ()=>(await query(`SELECT cell,min(lng) AS lng,min(lat) AS lat,count(*) AS count FROM ${table('reports')} GROUP BY cell`)).rows.map(r=>({point:[r.lng,r.lat],count:Number(r.count)})),
    reports:async ()=>(await query(`SELECT * FROM ${table('segment_reports')}`)).rows,
    ownedReports:async owner=>(await query(`SELECT * FROM ${table('segment_reports')} WHERE client=? AND deleted=0`,[owner])).rows,
    report:async id=>(await query(`SELECT * FROM ${table('segment_reports')} WHERE id=?`,[id])).rows[0],
    insertReport:(id,client,reason,parts,at)=>query(`INSERT INTO ${table('segment_reports')}(id,client,reason,parts,created_at,updated_at) VALUES(?,?,?,?,?,?)`,[id,client,reason,JSON.stringify(parts),at,at]),
    updateReport:(id,reason,parts,at)=>query(`UPDATE ${table('segment_reports')} SET reason=?,parts=?,updated_at=? WHERE id=?`,[reason,JSON.stringify(parts),at,id]),
    deleteReport:(id,at)=>query(`UPDATE ${table('segment_reports')} SET deleted=1,updated_at=? WHERE id=?`,[at,id]),
    reviews:async ()=>(await query(`SELECT unit_id,content FROM ${table('segment_reviews')}`)).rows,
    review:async id=>(await query(`SELECT content FROM ${table('segment_reviews')} WHERE unit_id=?`,[id])).rows[0],
    saveReview:(id,review)=>query(`INSERT INTO ${table('segment_reviews')}(unit_id,content) VALUES(?,?) ON CONFLICT(unit_id) DO UPDATE SET content=excluded.content`,[id,JSON.stringify(review)]),
    audit:(kind,target,actor,at,content)=>query(`INSERT INTO ${table('segment_audit')}(kind,target,actor,at,content) VALUES(?,?,?,?,?)`,[kind,target,actor,at,JSON.stringify(content)]),
    audits:async ()=>(await query(`SELECT * FROM ${table('segment_audit')} ORDER BY id DESC LIMIT 200`)).rows,
  }
}
export function createSqliteStore(db) {
  db.exec('PRAGMA journal_mode = WAL;'+schema(false))
  let pending=Promise.resolve()
  const serial=work=>{const result=pending.then(work);pending=result.catch(()=>{});return result}
  const execute=(sql,values=[])=>{
    const statement=db.prepare(sql)
    return statement.columns().length?{rows:statement.all(...values)}:{rows:[],rowCount:Number(statement.run(...values).changes)}
  }
  const adapter={query:(sql,values)=>serial(()=>execute(sql,values)),close:()=>serial(()=>db.close()),
    transaction:work=>serial(async()=>{
      db.exec('BEGIN IMMEDIATE')
      try{const result=await work({query:async(sql,values)=>execute(sql,values)});db.exec('COMMIT');return result}
      catch(error){db.exec('ROLLBACK');throw error}
    })}
  return repository(adapter)
}
export async function createPostgresStore(pool) {
  await pool.query(schema(true))
  const execute=(client,sql,values=[])=>{
    let index=0
    return client.query(sql.replace(/\?/g,()=>'$'+(++index)),values)
  }
  const adapter={query:(sql,values)=>execute(pool,sql,values),close:()=>pool.end(),transaction:async work=>{
    const client=await pool.connect()
    try{
      await client.query('BEGIN')
      const result=await work({query:(sql,values)=>execute(client,sql,values)})
      await client.query('COMMIT');return result
    }catch(error){await client.query('ROLLBACK');throw error}
    finally{client.release()}
  }}
  return repository(adapter,true)
}
export async function openCommunityStore({databaseUrl,filename,render=false}) {
  if(databaseUrl) {
    let url
    try{url=new URL(databaseUrl)}catch{throw new Error('DATABASE_URL must be a valid PostgreSQL connection string')}
    if(!['postgres:','postgresql:'].includes(url.protocol))throw new Error('DATABASE_URL must be a PostgreSQL connection string')
    // TLS options in connection URLs otherwise override pg's certificate verification.
    for(const key of ['sslmode','sslcert','sslkey','sslrootcert'])url.searchParams.delete(key)
    const loopback=['localhost','127.0.0.1','[::1]'].includes(url.hostname)
    // Render's private database endpoint uses a self-signed TLS certificate.
    // This exception is restricted to Render's internal short hostname; public
    // database endpoints continue to require a trusted certificate.
    const renderInternal=render&&/^dpg-[a-z0-9]+-[a-z]$/.test(url.hostname)
    const pool=new pg.Pool({connectionString:url.href,ssl:loopback?false:{rejectUnauthorized:!renderInternal},max:3,idleTimeoutMillis:10000,connectionTimeoutMillis:10000})
    pool.on('error',()=>console.error('Community database connection interrupted'))
    try{return await createPostgresStore(pool)}catch{await pool.end();throw new Error('Community database unavailable; check DATABASE_URL and database permissions')}
  }
  if(render)throw new Error('Render requires DATABASE_URL; ephemeral SQLite storage is disabled')
  mkdirSync(dirname(filename),{recursive:true})
  return createSqliteStore(new DatabaseSync(filename))
}
