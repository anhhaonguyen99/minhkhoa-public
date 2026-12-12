export function draftTabLabels(drafts, customers) {
  const names = new Map(customers.map(customer => [customer.id, customer.name?.trim() || 'Chưa chọn khách']));
  const totals = new Map();
  for (const draft of drafts) {
    const name = names.get(draft.customerId) || 'Chưa chọn khách';
    totals.set(name, (totals.get(name) || 0) + 1);
  }
  const positions = new Map();
  return drafts.map(draft => {
    const name = names.get(draft.customerId) || 'Chưa chọn khách';
    const position = (positions.get(name) || 0) + 1;
    positions.set(name, position);
    return totals.get(name) > 1 ? `${name} ${position}` : name;
  });
}
