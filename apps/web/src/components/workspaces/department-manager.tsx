'use client';

import {useEffect,useState,type FormEvent} from 'react';
import {webApi} from '@/client/api';

type Department={id:string;name:string};
export function DepartmentManager({workspaceId,canManage}:{workspaceId:string;canManage:boolean}){
  const [items,setItems]=useState<Department[]>([]);
  const [name,setName]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  useEffect(()=>{
    const controller=new AbortController();
    void webApi<Department[]>(`/workspaces/${workspaceId}/departments`,{signal:controller.signal})
      .then(rows=>{if(!controller.signal.aborted)setItems(rows);})
      .catch(()=>{if(!controller.signal.aborted)setError('Birim listesi yüklenemedi.');});
    return ()=>controller.abort();
  },[workspaceId]);
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const value=name.trim();
    if(value.length<2||value.length>120)return;
    setBusy(true);setError('');
    try{
      const created=await webApi<Department>(`/workspaces/${workspaceId}/departments`,{
        method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:value}),
      });
      setItems(old=>[...old,created].sort((a,b)=>a.name.localeCompare(b.name,'tr')));
      setName('');
    }catch{setError('Birim eklenemedi. Aynı isimde birim bulunup bulunmadığını ve yetkinizi kontrol edin.');}
    finally{setBusy(false);}
  }
  return <section aria-label="Kurum birimleri" className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5">
    <h2 className="text-lg font-semibold text-slate-950">Kurum birimleri</h2>
    <p className="text-sm text-slate-600">Aynı kuruma birden fazla birim ekleyin. Personeli eklerken bağlı olduğu birimi seçebilirsiniz.</p>
    <ul className="flex flex-wrap gap-2">{items.map(item=><li key={item.id} className="rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-800">{item.name}</li>)}</ul>
    {error?<p role="alert" className="text-sm text-rose-800">{error}</p>:null}
    {canManage?<form onSubmit={event=>void submit(event)} className="flex flex-col gap-2 sm:flex-row">
      <label className="flex-1 text-sm font-medium">Yeni birim adı
        <input aria-label="Yeni birim adı" required minLength={2} maxLength={120} value={name}
          onChange={e=>setName(e.target.value)} placeholder="Örn. Zabıta Müdürlüğü"
          className="mt-1 block min-h-10 w-full rounded-lg border border-slate-300 px-3"/>
      </label>
      <button type="submit" disabled={busy||name.trim().length<2}
        className="self-end rounded-lg bg-teal-800 px-4 py-2.5 font-semibold text-white disabled:opacity-50">{busy?'Ekleniyor…':'Birim ekle'}</button>
    </form>:null}
  </section>;
}
