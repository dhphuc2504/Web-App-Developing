export function reject(message, status = 400) {
  throw Object.assign(new Error(message), {status});
}

export const isKey = value => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
export const rooms = [
  {id:'general', name:'General', description:'The shared conversation.'},
  {id:'random', name:'Random', description:'Off-topic and unexpected.'}
];

export function canonicalContent(blocks) {
  if (!Array.isArray(blocks) || blocks.length > 100) reject('Use up to 100 paragraphs or lists.');
  let characters = 0;
  function cleanRuns(runs) {
    if (!Array.isArray(runs) || runs.length > 300) reject('Invalid text formatting.');
    return runs.map(run => {
      if (!run || typeof run.text !== 'string') reject('Invalid text.');
      const text = run.text.replace(/\r\n?/g,'\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,'');
      characters += text.length;
      if (characters > 8000) reject('Keep your message within 8,000 characters.');
      const result = {text};
      if (run.bold === true) result.bold = true;
      if (run.italic === true) result.italic = true;
      if (run.href !== undefined) {
        let url;
        try { url = new URL(run.href); } catch { reject('Use a full http or https link.'); }
        if (!['http:','https:'].includes(url.protocol) || url.href.length > 2048) reject('Use a full http or https link.');
        result.href = url.href;
      }
      return result;
    });
  }
  return blocks.map(block => {
    if (block?.type === 'paragraph') return {type:'paragraph', runs:cleanRuns(block.runs)};
    if (!['bullet','number'].includes(block?.type) || !Array.isArray(block.items) || block.items.length > 100)
      reject('Unsupported paragraph or list.');
    return {type:block.type, items:block.items.map(cleanRuns)};
  });
}

export function hasText(blocks) {
  return blocks.some(b => (b.items || [b.runs]).some(runs => runs.some(r => r.text.trim())));
}
