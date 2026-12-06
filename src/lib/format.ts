export const formatNumber=(value:number)=>Math.round(value).toLocaleString('ko-KR')
export const formatDate=(value:string)=>value?new Date(value).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'}):'자료 미확인'
export const toDateInput=(value:string)=>value?new Date(Date.parse(value)+9*3600000).toISOString().slice(0,16):''
export function download(name:string,text:string,type:string) {const url=URL.createObjectURL(new Blob([text],{type})),link=document.createElement('a');link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
