'use client';

import {useEffect,useState,type FormEvent} from 'react';
import {webApi} from '@/client/api';

type Category={id:string;code:string;displayName:string;active:boolean};
function categoryCode(value:string){
  const normalized=value.normalize('NFKD').replace(/[\u0300-\u036f]/g,'')
    .replace(/ı/g,'i').replace(/İ/g,'I').replace(/[^A-Za-z0-9]+/g,'_').replace(/^_+|_+$/g,'').toUpperCase();
  return /^[A-Z]/.test(normalized)?normalized.slice(0,64):'ROLE_'+normalized.slice(0,58);
}
export function JobCategoryManager({workspaceId,canManage}:{workspaceId:string;canManage:boolean}){
  const [items,setItems]=useState<Category[]>([]);
  const [name,setName]=useState('');
  const [code,setCode]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  useEffect(()=>{
    const controller=new AbortController();
    void webApi<Category[]>(`/workspaces/${workspaceId}/job-categories`,{signal:controller.signal})
      .then(rows=>{if(!controller.signal.aborted)setItems(rows);})
      .catch(()=>{if(!controller.signal.aborted)setError('Meslek listesi yüklenemedi.');});
    return ()=>controller.abort();
  },[workspaceId]);
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(name.trim().length<2)return;
    setBusy(true);setError('');
    try{
      const created=await webApi<Category>(`/workspaces/${workspaceId}/job-categories`,{
        method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({displayName:name.trim(),code:code.trim().toUpperCase()}),
      });
      setItems(rows=>[...rows,created]);
      setName('');setCode('');
    }catch{setError('Meslek eklenemedi. Kodun tekrar etmediğini ve yetkinizi kontrol edin.');}
    finally{setBusy(false);}
  }
  return <section aria-label="Meslek yönetimi" className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5">
    <h2 className="text-lg font-semibold text-slate-950">Meslekler / görev kategorileri</h2>
    <p className="text-sm text-slate-600">Belediye ve diğer kurumlarda hazır sağlık meslekleri eklenmez. Kurumunuza uygun meslekleri siz oluşturursunuz.</p>
    {items.length ? <ul className="flex flex-wrap gap-2">{items.filter(x=>x.active).map(item=>
      <li key={item.id} className="rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-800">{item.displayName}</li>)}</ul>
      : <p className="text-sm text-slate-600">Henüz meslek tanımlanmadı.</p>}
    {error?<p role="alert" className="text-sm text-rose-800">{error}</p>:null}
    {canManage?<form onSubmit={event=>void submit(event)} className="grid gap-2 sm:grid-cols-2">
      <label className="text-sm font-medium">Meslek adı
        <input aria-label="Yeni meslek adı" required minLength={2} maxLength={120} value={name}
          onChange={e=>{setName(e.target.value);setCode(categoryCode(e.target.value));}}
          placeholder="Örn. Zabıta memuru" className="mt-1 block min-h-10 w-full rounded-lg border border-slate-300 px-3"/>
      </label>
      <label className="text-sm font-medium">Meslek kodu
        <input aria-label="Meslek kodu" required pattern="[A-Za-z][A-Za-z0-9_]{1,63}" maxLength={64}
          value={code} onChange={e=>setCode(e.target.value.toUpperCase())}
          placeholder="Örn. ZABITA_MEMURU" className="mt-1 block min-h-10 w-full rounded-lg border border-slate-300 px-3"/>
      </label>
      <button type="submit" disabled={busy||name.trim().length<2}
        className="rounded-lg bg-teal-800 px-4 py-2.5 font-semibold text-white disabled:opacity-50 sm:col-span-2 sm:justify-self-start">{busy?'Ekleniyor…':'Meslek ekle'}</button>
    </form>:null}
  </section>;
}
