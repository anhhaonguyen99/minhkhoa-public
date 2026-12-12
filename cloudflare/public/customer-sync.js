// One customer list for every warehouse. Goods stay separate per warehouse; customers are
// the same everywhere: same code, name, phone, address. A customer is identified across
// warehouses by its shared key `gid` (or its id when it was created after the merge, since
// it is then copied with the same id). Debt stays per warehouse (each keeps its own ledger
// and opening debt) and is added up in "Công nợ tổng hợp".
export const SHARED=['code','name','phone','address','legacyCodes'];
export const ORDER=['giay','nep','khac','soquy'];
export const gidOf=c=>c.gid||c.id;
export const foldName=v=>String(v??'').normalize('NFD').replace(/\p{M}/gu,'').replace(/đ/gi,'d').toLowerCase().replace(/[^a-z0-9]/g,'');
const codeNo=code=>{const m=/^KH(\d+)$/i.exec(String(code||''));return m?Number(m[1]):0};
const nextCode=used=>{let n=Math.max(0,...[...used].map(codeNo))+1;return 'KH'+String(n).padStart(3,'0')};
const fingerprint=c=>JSON.stringify([gidOf(c),...SHARED.map(k=>c[k]??'')]);

// Union of the customer lists of several warehouses (in ORDER: Kho giấy first, its codes win).
// Customers match by shared key, else by the same name (ignoring case / accents / spaces).
export function planMerge(spaces){
  const master=[],byGid=new Map(),byName=new Map(),codes=new Set(),moves=[];
  const sorted=[...spaces].sort((a,b)=>(ORDER.indexOf(a.id)+1||9)-(ORDER.indexOf(b.id)+1||9));
  for(const sp of sorted)for(const c of sp.data?.customers||[]){
    let m=byGid.get(gidOf(c))||byName.get(foldName(c.name));
    if(m){
      for(const k of ['phone','address'])if(!m[k]&&c[k])m[k]=c[k];
      if(c.legacyCodes?.length)m.legacyCodes=[...new Set([...(m.legacyCodes||[]),...c.legacyCodes])];
      if(c.code!==m.code)moves.push({space:sp.id,name:c.name,from:c.code,to:m.code,merged:true});
    }else{
      m={gid:gidOf(c),code:c.code,name:c.name,phone:c.phone||'',address:c.address||'',...(c.legacyCodes?.length?{legacyCodes:[...c.legacyCodes]}:{})};
      if(!m.code||codes.has(m.code)){const old=m.code;m.code=nextCode(codes);moves.push({space:sp.id,name:c.name,from:old,to:m.code,merged:false})}
      codes.add(m.code);master.push(m);byGid.set(m.gid,m);
      const k=foldName(c.name);if(k&&!byName.has(k))byName.set(k,m);
    }
    byGid.set(gidOf(c),m);
  }
  const perSpace=Object.fromEntries(spaces.map(sp=>{const have=new Set();for(const c of sp.data?.customers||[])have.add((byGid.get(gidOf(c))||{}).gid);return [sp.id,{added:master.filter(m=>!have.has(m.gid)).length,total:(sp.data?.customers||[]).length}]}));
  return {master,moves,perSpace};
}

// Put shared customers into one warehouse: update the matching customer (shared fields only),
// add the missing ones (no opening debt). Returns how many were added / updated.
export function upsertShared(state,list,{matchByName=false}={}){
  state.customers??=[];let added=0,updated=0;
  const byGid=new Map(state.customers.map(c=>[gidOf(c),c])),byName=new Map(state.customers.map(c=>[foldName(c.name),c]));
  const codes=new Map(state.customers.map(c=>[c.code,c]));
  // Match first, and free the codes of matched customers, so renumbering (KH002 → KH003 here,
  // a new KH002 there) never collides with a code that is about to change.
  const pairs=list.map(src=>({src,key:gidOf(src),t:byGid.get(gidOf(src))||(matchByName?byName.get(foldName(src.name)):null)||null}));
  for(const p of pairs)if(p.t&&codes.get(p.t.code)===p.t)codes.delete(p.t.code);
  pairs.sort((a,b)=>(a.t?0:1)-(b.t?0:1));
  for(const {src,key,t:found} of pairs){
    let t=found,code=src.code;const other=codes.get(code);
    if(other&&other!==t){code=nextCode(new Set([...codes.keys(),...list.map(x=>x.code)]));console.warn('Trùng mã khách',src.code,'→',code)}
    if(t){
      const before=fingerprint(t);
      if(t.id!==key)t.gid=key;
      for(const k of ['name','phone','address'])t[k]=src[k]??'';t.code=code;
      if(src.legacyCodes?.length)t.legacyCodes=[...new Set([...(t.legacyCodes||[]),...src.legacyCodes])];
      if(fingerprint(t)!==before)updated++;
    }else{
      t={id:key,code,name:src.name,phone:src.phone||'',address:src.address||'',...(src.legacyCodes?.length?{legacyCodes:[...src.legacyCodes]}:{}),openingDebt:0,historicalSales:0,historicalNetSales:0,lastTransactionDate:''};
      if(state.customers.some(c=>c.id===t.id)){t.id=key+'-'+Math.random().toString(36).slice(2,7);t.gid=key}
      state.customers.push(t);byGid.set(key,t);added++;
    }
    codes.set(code,t);
  }
  return {added,updated};
}

// Customers whose shared fields changed between two lists of the same warehouse.
export function changedCustomers(before,after){
  const old=new Map((before||[]).map(c=>[c.id,fingerprint(c)]));
  return (after||[]).filter(c=>old.get(c.id)!==fingerprint(c)).map(c=>({gid:gidOf(c),...Object.fromEntries(SHARED.map(k=>[k,c[k]]))}));
}
