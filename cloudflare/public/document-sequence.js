// IDs are stable; only newly created automatic display numbers may be reassigned
// when another session has already used the same number.
export function allocateConcurrentNumbers(base,local,remote){
  const next=structuredClone(local),changed=new Map();
  for(const [collection,field,pattern] of [
    ['orders','orderNo',/^(BH|HD[GNK]?)?\d+$/],['inventoryDocs','docNo',/^(KK|KKN|KKX|PN|PX|TH)\d+$/],
    ['cashVouchers','no',/^(PT|PC)\d+$/],['debtAdjustments','docNo',/^(CK|DC)\d+$/],['customers','code',/^KH\d+$/]
  ]){
    const old=new Set((base[collection]||[]).map(row=>row.id)),existing=new Map((remote[collection]||[]).map(row=>[row.id,row]));
    const used=new Map((remote[collection]||[]).map(row=>[row[field],row.id]));
    for(const row of next[collection]||[]){
      if(old.has(row.id)||existing.has(row.id)||!pattern.test(row[field]||''))continue;
      const previous=row[field];
      if(used.has(previous)&&used.get(previous)!==row.id){
        const prefix=previous.match(/^[A-Z]+/)?.[0]||'',width=previous.length-prefix.length;
        let n=Math.max(0,...[...used.keys(),...(next[collection]||[]).map(r=>r[field])].filter(x=>prefix?String(x).startsWith(prefix):/^\d+$/.test(String(x))).map(x=>parseInt(String(x).slice(prefix.length),10)||0))+1;
        row[field]=prefix+String(n).padStart(width,'0');changed.set(row.id,{previous,value:row[field]});
      }
      used.set(row[field],row.id);
    }
  }
  for(const row of next.ledger||[]){const change=changed.get(row.orderId);if(change){row.orderNo=change.value;if(row.description)row.description=row.description.replace(change.previous,change.value)}}
  for(const row of next.orders||[]){const change=changed.get(row.receiptId);if(change)row.receiptNo=change.value}
  for(const row of next.cashVouchers||[]){const change=changed.get(row.saleOrderId);if(change){row.saleOrderNo=change.value;if(row.note)row.note=row.note.replace(change.previous,change.value)}}
  for(const row of next.inventoryDocs||[]){const change=changed.get(row.returnOrderId);if(change)row.returnOrderNo=change.value}
  const oldDocs=new Set([...(base.inventoryDocs||[]),...(remote.inventoryDocs||[])].map(d=>d.id));
  const lots=new Set((remote.inventoryDocs||[]).flatMap(d=>(d.lines||[]).map(l=>`${l.productId}/${l.palletCode}`)));
  for(const doc of next.inventoryDocs||[]){
    if(oldDocs.has(doc.id)||doc.type!=='receipt')continue;
    for(const line of doc.lines||[]){
      if(!line.autoPallet||!line.palletCode)continue;
      const prefix=line.palletCode.replace(/-\d+$/,'');let n=Number(line.palletCode.slice(prefix.length+1))||1;
      while(lots.has(`${line.productId}/${line.palletCode}`))line.palletCode=prefix+'-'+String(++n).padStart(2,'0');
      lots.add(`${line.productId}/${line.palletCode}`);
    }
  }
  return next;
}
