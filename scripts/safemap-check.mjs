import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { safemapTile } from '../server/safemap.mjs'

// Exercise the same server-side proxy as the map, without printing the key or
// changing report data. The PNG is a real upstream response, never a fixture.
for (const file of ['.env.local', '.env']) {
  if (existsSync(file)) process.loadEnvFile(file)
}
const key = process.env.SAFEMAP_SERVICE_KEY?.trim()
if (!key) {
  console.error(JSON.stringify({ result: 'not_connected', code: 'safemap_key_missing', message: '.env.local의 SAFEMAP_SERVICE_KEY에 발급된 키를 설정해 주세요.' }))
  process.exitCode = 1
} else {
  const params = new URLSearchParams({ bbox: '127.140,35.810,127.155,35.825', width: '512', height: '512' })
  const result = await safemapTile(params, key)
  if (!result.data) {
    console.error(JSON.stringify({ result: 'failed', status: result.status, code: result.code, message: '실제 지도 응답을 받지 못했습니다. 키의 이용 상태와 서비스 권한·네트워크를 확인해 주세요.' }))
    process.exitCode = 1
  } else if (result.data.toString('ascii', 12, 16) !== 'IHDR' || result.data.readUInt32BE(16) !== 512 || result.data.readUInt32BE(20) !== 512) {
    console.error(JSON.stringify({ result: 'failed', code: 'unexpected_image_size' }))
    process.exitCode = 1
  } else {
    const folder = resolve('test-results/safemap')
    mkdirSync(folder, { recursive: true })
    const file = resolve(folder, 'wansan-crime-map.png')
    writeFileSync(file, result.data)
    console.log(JSON.stringify({ result: 'passed', source: '생활안전지도 범죄주의구간(전체)', width: 512, height: 512, bytes: result.data.length, artifact: file }))
  }
}
