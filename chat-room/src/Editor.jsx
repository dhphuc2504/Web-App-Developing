import React,{useEffect,useRef} from 'react';
import {createEditor,registerRichText,registerHistory,createEmptyHistoryState,registerList,
  ListNode,ListItemNode,LinkNode,FORMAT_TEXT_COMMAND,$getRoot,$getSelection,$isRangeSelection,
  $insertList,$removeList,$toggleLink,$createTextNode} from '../vendor/lexical.js';

function runs(node,href) {
  if (node.type==='linebreak') return [{text:'\n'}];
  if (node.type==='text') return [{text:node.text,bold:Boolean(node.format&1),italic:Boolean(node.format&2),...(href?{href}:{})}];
  return (node.children||[]).flatMap(child=>runs(child,node.type==='link'?node.url:href));
}

export function blocksFrom(state) {
  if (!state) return [];
  return state.root.children.map(node=>node.type==='list'
    ? {type:node.listType==='number'?'number':'bullet',items:node.children.map(child=>runs(child))}
    : {type:'paragraph',runs:runs(node)});
}

export function Editor({initial,onChange,disabled,onSend}) {
  const surface=useRef(null), editor=useRef(null), callbacks=useRef({});
  callbacks.current={onChange,onSend};
  useEffect(()=>{
    const instance=createEditor({namespace:'Relay',nodes:[ListNode,ListItemNode,LinkNode],
      theme:{text:{bold:'rich-bold',italic:'rich-italic'}},onError:err=>console.error(err)});
    editor.current=instance;
    instance.setRootElement(surface.current);
    const clean=[registerRichText(instance),registerList(instance),registerHistory(instance,createEmptyHistoryState(),300)];
    if(initial) instance.setEditorState(instance.parseEditorState(initial));
    clean.push(instance.registerUpdateListener(({editorState})=>callbacks.current.onChange(editorState.toJSON())));
    return ()=>{clean.forEach(fn=>fn());instance.setRootElement(null);};
  },[]);
  useEffect(()=>{editor.current.setEditable(!disabled);},[disabled]);

  function action(command) {
    const instance=editor.current;
    if (command==='bold'||command==='italic') return instance.dispatchCommand(FORMAT_TEXT_COMMAND,command);
    let url;
    if (command==='link') {
      const answer=window.prompt('Enter an http or https URL');
      if (!answer) return;
      try {url=new URL(answer);if(!['http:','https:'].includes(url.protocol))throw Error();}
      catch {window.alert('Use a full http or https URL.');return;}
    }
    instance.update(()=>{
      const selection=$getSelection();
      if (!$isRangeSelection(selection)) return;
      if (url) {
        if (selection.isCollapsed()) {
          const text=$createTextNode(url.href);
          selection.insertNodes([text]);
          text.select(0,text.getTextContentSize());
        }
        $toggleLink(url.href);
      } else {
        let node=selection.anchor.getNode();
        while(node && node.getType()!=='list') node=node.getParent();
        if(node?.getListType()===command) $removeList();
        else $insertList(command);
      }
    });
    instance.focus();
  }
  return <>
    <div className="formatbar" role="toolbar" aria-label="Text formatting">
      {[[<b>B</b>,'bold','Bold'],[<i>I</i>,'italic','Italic'],['• ☰','bullet','Bulleted list'],['1. ☰','number','Numbered list'],['↗','link','Insert link']].map(([label,id,title])=>
        <button key={id} type="button" title={title} aria-label={title} disabled={disabled}
          onMouseDown={e=>e.preventDefault()} onClick={()=>{editor.current.focus(()=>action(id));}}>{label}</button>)}
    </div>
    <div className="editor" role="textbox" aria-label="Message" aria-multiline="true" ref={surface} contentEditable={!disabled}
      suppressContentEditableWarning onKeyDown={e=>{if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)){e.preventDefault();callbacks.current.onSend();}}}/>
  </>;
}
