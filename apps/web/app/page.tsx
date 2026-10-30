import Link from 'next/link';

export default function HomePage() {
  return (
    <main className="min-h-screen overflow-hidden px-5 py-6 sm:px-8 lg:px-12">
      <header className="mx-auto flex max-w-7xl items-center justify-between">
        <Link href="/" className="flex items-center gap-3 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-teal-700">
          <span aria-hidden="true" className="grid size-11 place-items-center rounded-2xl bg-teal-800 text-lg font-bold text-white">N</span>
          <span className="text-sm font-bold tracking-tight text-slate-800 sm:text-base">Nöbet Çizelgesi</span>
        </Link>
        <Link href="/login" className="rounded-full border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 shadow-sm transition hover:border-teal-700 hover:text-teal-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700">
          Giriş yap
        </Link>
      </header>

      <section className="mx-auto grid max-w-7xl items-center gap-12 pb-16 pt-16 sm:pt-24 lg:grid-cols-[1.08fr_0.92fr] lg:gap-20 lg:pb-28 lg:pt-28">
        <div>
          <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-teal-100 bg-white px-3 py-1.5 text-xs font-semibold text-teal-800 shadow-sm">
            <span aria-hidden="true" className="size-2 rounded-full bg-teal-500" />
            Kurumlar ve ekipler için planlama
          </div>
          <h1 className="max-w-2xl text-4xl font-semibold leading-[1.12] tracking-tight text-slate-900 sm:text-5xl lg:text-6xl">
            Ekibinizin nöbet planı, <span className="text-teal-800">biriminizin kontrolünde.</span>
          </h1>
          <p className="mt-6 max-w-xl text-base leading-7 text-slate-600 sm:text-lg sm:leading-8">
            Kendi çalışma alanınızı oluşturun. Planlamanızı ekibinizin ihtiyaçlarına göre hazırlayın ve değişiklikleri tek yerde takip edin.
          </p>
          <div className="mt-9 flex flex-col gap-3 sm:flex-row sm:items-center">
            <Link href="/register" className="inline-flex min-h-12 items-center justify-center rounded-xl bg-teal-800 px-6 text-sm font-semibold text-white shadow-lg shadow-teal-900/10 transition hover:bg-teal-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-800">
              Çalışma alanımı oluştur <span aria-hidden="true" className="ml-2">→</span>
            </Link>
            <p className="text-center text-xs leading-5 text-slate-500 sm:px-2 sm:text-left">Kurum yöneticisi daveti gerekmez.</p>
          </div>
          <div className="mt-12 flex flex-wrap gap-x-6 gap-y-3 border-t border-slate-200 pt-6 text-xs font-medium text-slate-500">
            <span className="inline-flex items-center gap-2"><span aria-hidden="true" className="text-teal-700">✓</span> Biriminize özel çalışma alanı</span>
            <span className="inline-flex items-center gap-2"><span aria-hidden="true" className="text-teal-700">✓</span> Rol tabanlı erişim</span>
          </div>
        </div>

        <div aria-label="Nöbet paneli önizlemesi" className="relative mx-auto w-full max-w-xl lg:max-w-none">
          <div aria-hidden="true" className="absolute -right-8 -top-8 size-44 rounded-full bg-emerald-100/80 blur-3xl" />
          <div className="relative rounded-[2rem] border border-white bg-white p-3 shadow-2xl shadow-slate-900/10 sm:p-5">
            <div className="rounded-[1.5rem] bg-slate-50 p-4 sm:p-6">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.14em] text-teal-800">Çalışma alanınız</p>
                  <p className="mt-2 text-lg font-semibold text-slate-900 sm:text-xl">Operasyon Birimi</p>
                  <p className="mt-1 text-sm text-slate-500">Örnek Kurum</p>
                </div>
                <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-800">Birim sahibi</span>
              </div>
              <div className="mt-7 grid grid-cols-3 gap-2 sm:gap-3">
                {['Personel', 'Vardiyalar', 'Çizelgeler'].map((item, index) => (
                  <div key={item} className="rounded-2xl border border-slate-200 bg-white p-3 sm:p-4">
                    <div aria-hidden="true" className={`mb-4 size-8 rounded-xl ${index === 0 ? 'bg-teal-100' : index === 1 ? 'bg-amber-100' : 'bg-sky-100'}`} />
                    <p className="text-[11px] font-medium text-slate-500 sm:text-xs">{item}</p>
                    <p className="mt-1 text-sm font-semibold text-slate-400 sm:text-base">Yakında</p>
                  </div>
                ))}
              </div>
              <div className="mt-4 rounded-2xl border border-dashed border-teal-200 bg-teal-50/70 p-4 sm:p-5">
                <p className="text-sm font-semibold text-slate-800">Planlamaya hazır mısınız?</p>
                <p className="mt-1 text-xs leading-5 text-slate-600">Önce biriminizi oluşturun; ekibinizi ve vardiyalarınızı daha sonra ekleyebilirsiniz.</p>
                <div aria-hidden="true" className="mt-4 h-2 w-2/3 rounded-full bg-teal-200" />
              </div>
            </div>
          </div>
          <p className="mt-4 text-center text-xs text-slate-500">Bu önizleme örnektir; çalışma alanları birbirinden bağımsızdır.</p>
        </div>
      </section>

      <footer className="mx-auto flex max-w-7xl flex-col gap-2 border-t border-slate-200 py-5 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between">
        <span>Nöbet Çizelgesi · Her sektöre uygun nöbet ve vardiya planlama</span>
        <span>Uygulama içi yayımlama, kurum onay sürecinden ayrıdır.</span>
      </footer>
    </main>
  );
}
