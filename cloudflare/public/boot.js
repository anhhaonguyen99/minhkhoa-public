const message=document.querySelector('#boot-message');
const timeout=setTimeout(()=>{if(message)message.textContent='Kết nối đang chậm. Bạn có thể tải lại trang để thử lại.'},15000);
import('./app.js').then(()=>clearTimeout(timeout)).catch(error=>{
  clearTimeout(timeout);
  console.error('Application startup failed',error);
  document.body.classList.add('cloud-loading');
  let overlay=document.querySelector('.cloud-login');
  if(!overlay){overlay=document.createElement('div');overlay.className='cloud-login';document.body.append(overlay)}
  overlay.innerHTML='<section class="cloud-login-card"><span class="cloud-logo">MK</span><h1>Đăng nhập Minh Khoa</h1><p role="alert">Không tải được ứng dụng hoặc kết nối dữ liệu. Hãy kiểm tra mạng và thử lại.</p><a class="btn primary" href="">Thử lại</a></section>';
  if(/kết nối|fetch|network|timeout/i.test(error?.message||''))overlay.querySelector('[role="alert"]').textContent='Chưa kết nối được dữ liệu. Bản chưa đồng bộ trên máy vẫn được giữ; hãy thử lại khi có mạng.';
});
