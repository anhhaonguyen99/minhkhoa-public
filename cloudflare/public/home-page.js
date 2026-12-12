const __h=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const esc=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));

export const homeSections=[
  {id:'sales',icon:'▣',title:'Bán hàng',description:'Tạo đơn bán và mở các đơn nháp.'},
  {id:'purchase',icon:'⇣',title:'Nhập hàng',description:'Tạo phiếu nhập và quản lý pallet.'},
  {id:'products',icon:'◇',title:'Hàng hoá',description:'Mã hàng, tồn kho theo pallet, nhập xuất trong kỳ.'},
  {id:'customers',icon:'♙',title:'Khách hàng',description:'Danh sách và thông tin khách hàng.'},
  {id:'cashbook',icon:'₫',title:'Sổ quỹ',description:'Các khoản thu và chi tiền.'},
  {id:'documents',icon:'▧',title:'Chứng từ',description:'Tra cứu các phiếu đã lập.'}
];

export function visibleHomeSections({readonly=false,cashier=false}={}){
  if(cashier)return homeSections.filter(section=>section.id==='cashbook');
  return homeSections.filter(section=>!readonly||!['sales','purchase'].includes(section.id));
}

export function homePage(state,cloud){
  const sections=visibleHomeSections(cloud);
  const metrics=cloud.cashier?[
    ['Vai trò','Sổ quỹ'],['Khu vực',cloud.name]
  ]:[
    ['Đơn nháp',String(state.drafts?.length||0)],
    ['Mã hàng',String(state.products?.length||0)],
    ['Khách hàng',String(state.customers?.length||0)]
  ];
  return `<section class="home-page"><div class="home-hero"><p class="eyebrow">MINH KHOA · ${esc(cloud.name)}</p><h1>Trang chủ</h1><p>Chọn công việc cần làm bên dưới. <span class="home-hint-desktop">Đưa chuột sát mép trái màn hình để mở menu ở bất kỳ trang nào.</span><span class="home-hint-touch">Bấm ☰ góc trên để mở menu ở bất kỳ trang nào.</span></p></div><div class="home-quick">${metrics.map(([label,value])=>`<article><small>${esc(label)}</small><strong>${esc(value)}</strong></article>`).join('')}</div><h2 class="home-section-title">Trang làm việc</h2><div class="home-grid">${sections.map(section=>`<button type="button" class="home-card" data-nav="${section.id}"><span class="home-card-icon" aria-hidden="true">${section.icon}</span><strong>${__h(section.title)}</strong><small>${__h(section.description)}</small></button>`).join('')}</div></section>`;
}
