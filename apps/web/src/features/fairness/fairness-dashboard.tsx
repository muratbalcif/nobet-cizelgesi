'use client';

import { useEffect, useMemo, useState } from 'react';

type FairnessRow = {
  employeeId:string; fullName:string; fte:number; active:boolean; targetEligible:boolean; shiftCount:number; totalMinutes:number;
  nightCount:number; weekendCount:number; holidayCount:number; historicalMinutes:number;
  targetMinutes:number|null; deviationMinutes:number|null; deviationPercent:number|null;
  preferenceSatisfactionPercent:number|null; preferenceCount:number; preferenceSatisfiedCount:number; weightedImbalanceScore:number;
  verificationStatus:'VERIFIED'|'UNVERIFIED'; imbalanceComponents:Record<string,number>;
};
type Report = {
  workspaceId:string;year:number;month:number;timezone:string;
  totals:{assignments:number;minutes:number;night:number;weekend:number;holiday:number};
  rows:FairnessRow[];weights:Record<string,number>|null;
  byRevision:{scheduleId:string;revisionId:string;revisionNumber:number;ruleSetVersion:{id:string;version:number}|null;weights:Record<string,number>;rows:FairnessRow[]}[];
  revisionRefs:{scheduleId:string;revisionId:string;revisionNumber:number;revisionStatus:string}[];
  ruleSetVersion:{id:string;version:number}|null;
  limitations:string[];externalStaff:{verificationStatus:string;rows:{requestId:string;displayName:string;sourceUnitLabel:string;status:string;startsAt:string;endsAt:string}[];note:string};
  scoring:{kind:string;notes:string};
};
const labels:Record<string,string>={totalShiftWeight:'Toplam nöbet',nightWeight:'Gece',weekendWeight:'Hafta sonu',holidayWeight:'Resmî tatil',historyWeight:'Geçmiş yük'};
const shortNumber=(n:number)=>new Intl.NumberFormat('tr-TR',{maximumFractionDigits:1}).format(n);
const monthName=(year:number,month:number)=>new Intl.DateTimeFormat('tr-TR',{month:'long',year:'numeric'}).format(new Date(Date.UTC(year,month-1,1)));
const spanStyle:React.CSSProperties={fontSize:13,color:'#667085'};
const cardStyle:React.CSSProperties={background:'#fff',border:'1px solid #e5e7eb',borderRadius:14,padding:18};
const metricNames=[['shiftCount','Nöbet adedi'],['totalMinutes','Çalışma saati'],['nightCount','Gece'],['weekendCount','Hafta sonu'],['holidayCount','Resmî tatil'],['historicalMinutes','Geçmiş saat']] as const;

export function FairnessDashboard({workspaceId}:{workspaceId:string}) {
  const now=new Date();
  const [year,setYear]=useState(now.getFullYear());
  const [month,setMonth]=useState(now.getMonth()+1);
  const [report,setReport]=useState<Report|null>(null);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  const [metric,setMetric]=useState<typeof metricNames[number][0]>('totalMinutes');
  const [query,setQuery]=useState('');
  const [retry,setRetry]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    setLoading(true);setError('');setReport(null);
    fetch(`/api/backend/workspaces/${encodeURIComponent(workspaceId)}/schedules/fairness?year=${year}&month=${month}`,{
      credentials:'same-origin',cache:'no-store',signal:controller.signal
    }).then(async response=>{
      if(!response.ok) throw new Error(response.status===401?'Oturum açmanız gerekiyor.':response.status===403?'Bu çalışma alanına erişim yetkiniz yok.':`Rapor yüklenemedi (HTTP ${response.status}).`);
      return response.json() as Promise<Report>;
    }).then(setReport).catch(e=>{if(!controller.signal.aborted) setError(e instanceof Error?e.message:'Beklenmeyen hata');})
      .finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return ()=>controller.abort();
  },[workspaceId,year,month,retry]);
  const filtered=useMemo(()=>report?.rows.filter(r=>r.fullName.toLocaleLowerCase('tr').includes(query.toLocaleLowerCase('tr')))??[],[report,query]);
  const max=filtered.reduce((m,r)=>Math.max(m,metric==='totalMinutes'||metric==='historicalMinutes'?r[metric]/60:r[metric]),0)||1;
  const onChangeMonth=(delta:number)=>{
    const d=new Date(Date.UTC(year,month-1+delta,1));
    setYear(d.getUTCFullYear());setMonth(d.getUTCMonth()+1);
  };
  return <main style={{maxWidth:1220,margin:'0 auto',padding:'24px 16px',color:'#182230',fontFamily:'system-ui,sans-serif'}}>
    <header style={{display:'flex',justifyContent:'space-between',gap:12,alignItems:'center',flexWrap:'wrap'}}>
      <div><h1 style={{fontSize:28,fontWeight:750,margin:'0 0 6px'}}>Nöbet adaleti ve istatistikler</h1>
        <p style={{...spanStyle,margin:0}}>Aktif çizelge revizyonu · kişi bazlı yük dağılımı</p></div>
      <div style={{display:'flex',gap:8,alignItems:'center'}}>
        <button type="button" aria-label="Önceki ay" onClick={()=>onChangeMonth(-1)} style={cardStyle}>‹</button>
        <strong style={{minWidth:155,textAlign:'center',textTransform:'capitalize'}}>{monthName(year,month)}</strong>
        <button type="button" aria-label="Sonraki ay" onClick={()=>onChangeMonth(1)} style={cardStyle}>›</button>
      </div>
    </header>
    {loading&&<p role="status" style={{marginTop:28}}>İstatistikler yükleniyor…</p>}
    {error&&<section role="alert" style={{...cardStyle,marginTop:20,borderColor:'#f4b4b4'}}>
      <strong>İstatistikler alınamadı.</strong><p>{error}</p>
      <button type="button" onClick={()=>setRetry(x=>x+1)}>Yeniden dene</button>
    </section>}
    {report&&<>
      <section aria-label="Özet istatistikler" style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(165px,1fr))',gap:12,marginTop:24}}>
        {([['Toplam nöbet',report.totals.assignments],['Toplam saat',shortNumber(report.totals.minutes/60)],['Gece nöbeti',report.totals.night],['Hafta sonu',report.totals.weekend],['Tatil nöbeti',report.totals.holiday]] as const).map(([label,value])=>
          <div key={label} style={cardStyle}><div style={spanStyle}>{label}</div><strong style={{fontSize:27}}>{value}</strong></div>)}
      </section>
      <section style={{...cardStyle,marginTop:16}}>
        <h2 style={{fontSize:18,margin:'0 0 10px'}}>Dağılım karşılaştırması</h2>
        <div style={{display:'flex',gap:12,flexWrap:'wrap',marginBottom:18}}>
          <label>Ölçüm <select value={metric} onChange={e=>setMetric(e.target.value as typeof metric)} style={{padding:8,marginLeft:6,border:'1px solid #ccc',borderRadius:7}}>
            {metricNames.map(([key,label])=><option key={key} value={key}>{label}</option>)}
          </select></label>
          <label>Personel ara <input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Ad soyad" style={{padding:8,marginLeft:6,border:'1px solid #ccc',borderRadius:7}}/></label>
        </div>
        {filtered.length===0?<p>Bu dönem için görüntülenecek personel verisi bulunamadı.</p>:
        <div style={{display:'grid',gap:14}}>{filtered.map(row=>{
          const value=metric==='totalMinutes'||metric==='historicalMinutes'?row[metric]/60:row[metric];
          return <div key={row.employeeId} style={{display:'grid',gridTemplateColumns:'minmax(110px,190px) 1fr 58px',alignItems:'center',gap:12}}>
            <span style={{fontSize:14}}>{row.fullName}{row.verificationStatus==='UNVERIFIED'?' ⚠':''}</span>
            <div aria-label={`${row.fullName}: ${shortNumber(value)}`} style={{height:16,background:'#f1f3f7',borderRadius:8,overflow:'hidden'}}>
              <div style={{width:`${Math.max(0,Math.min(100,value/max*100))}%`,height:'100%',background:'#496fa8',borderRadius:8}}/></div>
            <strong style={{fontSize:14,textAlign:'right'}}>{shortNumber(value)}</strong>
          </div>;
        })}</div>}
      </section>
      <section style={{...cardStyle,marginTop:16,overflowX:'auto'}}>
        <h2 style={{fontSize:18,margin:'0 0 12px'}}>Personel bazlı ayrıntılar</h2>
        <table style={{width:'100%',borderCollapse:'collapse',fontSize:13,minWidth:780}}>
          <thead><tr>{['Personel','Durum','FTE','Nöbet','Saat','Hedef saat','Sapma','Gece','Hafta sonu','Tatil','Geçmiş saat','Tercih','Denge puanı'].map(v=><th key={v} scope="col" style={{padding:9,textAlign:'left',borderBottom:'1px solid #ddd'}}>{v}</th>)}</tr></thead>
          <tbody>{filtered.map(row=><tr key={row.employeeId}>
            {[row.fullName,row.active?'Aktif':'Pasif · geçmiş atama',shortNumber(row.fte),row.shiftCount,shortNumber(row.totalMinutes/60),row.targetMinutes===null?'—':shortNumber(row.targetMinutes/60),row.deviationMinutes===null?'—':shortNumber(row.deviationMinutes/60),row.nightCount,row.weekendCount,row.holidayCount,shortNumber(row.historicalMinutes/60),row.preferenceSatisfactionPercent===null?'Veri yok':`${shortNumber(row.preferenceSatisfactionPercent)}% (${row.preferenceSatisfiedCount}/${row.preferenceCount})`,row.targetEligible?shortNumber(row.weightedImbalanceScore):'—'].map((v,i)=>
              <td key={i} style={{padding:9,borderBottom:'1px solid #eee'}}>{v}</td>)}
          </tr>)}</tbody>
        </table>
      </section>
      <section style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(260px,1fr))',gap:12,marginTop:16}}>
        <div style={cardStyle}><h2 style={{fontSize:18,marginTop:0}}>Kural ağırlıkları</h2>
          {Object.entries(report.weights??{}).map(([key,value])=><p key={key} style={{display:'flex',justifyContent:'space-between',margin:'8px 0'}}><span>{labels[key]??key}</span><strong>{value}</strong></p>)}
          {report.weights===null&&<p style={spanStyle}>Bu ay farklı kural sürümleri var. Ağırlıklar aşağıda revizyon bazında gösteriliyor.</p>}
          {report.byRevision.map(rev=><div key={rev.revisionId} style={{borderTop:'1px solid #eee',paddingTop:8,marginTop:8}}><strong>Revizyon #{rev.revisionNumber} · Kural v{rev.ruleSetVersion?.version??'tanımsız'}</strong><p style={spanStyle}>{Object.entries(rev.weights).map(([key,value])=>`${labels[key]??key}: ${value}`).join(' · ')}</p></div>)}
          <p style={spanStyle}>Bu puan karşılaştırma amaçlıdır; solver'ın optimizasyon puanı veya mevzuat uygunluğu değildir.</p></div>
        <div style={cardStyle}><h2 style={{fontSize:18,marginTop:0}}>Kaynak ve doğrulama</h2>
          <p style={spanStyle}>Kural sürümü: {report.ruleSetVersion?.version??'Tanımlı değil'}</p>
          <p style={spanStyle}>Kullanılan revizyon: {report.revisionRefs.map(r=>`#${r.revisionNumber} (${r.revisionStatus})`).join(', ')||'Yok'}</p>
          <p style={spanStyle}>Tercih karşılanma oranı: Yalnız kaydedilmiş ve vardiya ile doğrulanmış DAY/NIGHT/WEEKEND tercihleri üzerinden.</p>
          <p style={spanStyle}>Geçici personel: {report.externalStaff.verificationStatus} — kurumlar arası çakışmalar doğrulanmadı.</p>
          <p style={spanStyle}>Geçici görevlendirme talebi: {report.externalStaff.rows.length} (nöbet toplamlarına dahil değil)</p>
          {report.externalStaff.rows.map(x=><p key={x.requestId} style={spanStyle}>⚠ {x.displayName} · {x.sourceUnitLabel} · {x.status}</p>)}
          <p style={spanStyle}>Geçmiş yük: önceki 90 günlük yayımlanmış atamalardan.</p>
        </div>
      </section>
    </>}
  </main>;
}
