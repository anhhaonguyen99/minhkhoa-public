export function isTransient(error){
  return error?.code==='40001'||error?.name==='AbortError'||error?.name==='TimeoutError'||
    [408,429,502,503,504].includes(Number(error?.status))||
    /fetch|network|timeout|timed out|mất kết nối|AbortError/i.test(error?.message||'');
}
// 15 s for ordinary requests; large uploads (a whole warehouse snapshot can be 10 MB+)
// get extra time for the body to go out on a slow connection (~40 KB/s), up to 5 minutes.
export function requestTimeout(body){
  const size=typeof body==='string'?body.length:Number(body?.size||body?.byteLength||0);
  return Math.min(300000,15000+Math.ceil(size/40));
}
export async function timedFetch(input,options={}){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),requestTimeout(options.body));
  const abort=()=>controller.abort();options.signal?.addEventListener('abort',abort,{once:true});
  if(options.signal?.aborted)abort();
  try{return await fetch(input,{...options,signal:controller.signal})}
  finally{clearTimeout(timer);options.signal?.removeEventListener('abort',abort)}
}
export const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
export function syncMessage(error){
  if(isTransient(error))return 'Kết nối gián đoạn. Bản đang sửa được giữ lại; hệ thống sẽ thử lưu lại.';
  if(error?.code==='42501'||/jwt|refresh token|session.*expired/i.test(error?.message||''))return 'Phiên đăng nhập hết hạn hoặc tài khoản không còn quyền. Hãy sao lưu rồi đăng nhập lại.';
  return error?.message||'Chưa lưu được dữ liệu. Hãy thử lại hoặc tải bản sao lưu.';
}
