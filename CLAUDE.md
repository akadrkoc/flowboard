# Çalışma kuralları

- Değiştirmeden önce ilgili kodu oku. Rapordaki bulguları güncel kodda doğrula; satır numaraları kaymış olabilir.
- Mevcut özellikleri, görsel kimliği ve genel mimariyi koru. Projeyi baştan yazma, gereğinden karmaşık çözüm kurma.
- Yalnızca verilen prompt'un kapsamında kal. Kapsam dışında bir sorun bulursan düzeltme, listele.
- Her düzeltme için önce başarısız olan bir test yaz, sonra düzelt.
- Test silme veya atlama. TypeScript ve lint hatalarını susturma. Güvenlik kontrollerini kapatma.
- Çalıştırmadığın testi geçti diye yazma. Bir şeyi doğrulayamadıysan nedenini söyle.
- Koda sır yazma. Bir sır bulursan değerini gösterme; yerini ve nasıl yenileneceğini söyle.
- Production veritabanını kullanma. Saldırı, yük ve eşzamanlılık testlerini yalnızca yerelde yap, canlı siteye karşı asla.
- Benden onay almadan deploy etme, veri değiştiren geçiş çalıştırma, ücretli servis ekleme.
- Kod, junior bir geliştiricinin anlayıp sürdürebileceği kadar açık olsun. Önemli değişikliklerin nedenini kısaca yaz.
- Bitince şunu raporla: her madde için durum (düzeltildi ve doğrulandı / düzeltildi ama doğrulanmadı / uygulanamaz / çözülmedi), değişen dosyalar, çalıştırılan komutlar ve sonuçları, benim elle yapmam gerekenler.

# FlowBoard

Collaborative Kanban task management application.

## Tech Stack

- **Framework:** Next.js 16 (App Router, TypeScript), Node.js 24
- **Styling:** Tailwind CSS + shadcn/ui
- **Drag & Drop:** @dnd-kit/core + @dnd-kit/sortable
- **State:** Zustand
- **API:** Apollo Server (GraphQL) + graphqlFetch (lightweight client)
- **Database:** MongoDB Atlas + Mongoose
- **Real-time:** Socket.io (custom server)
- **Auth:** NextAuth.js v4 (Google + GitHub OAuth, JWT session)
- **Charts:** Recharts

## Project Structure

```
server.ts                 # Custom HTTP server (Next.js + Socket.io)
tsconfig.server.json      # TypeScript config for server.ts
src/
  app/
    page.tsx              # Ana sayfa - Board render + init
    settings/page.tsx     # Parola, tum cihazlardan cikis, pano yonetimi, hesap silme
    login/page.tsx        # Login sayfasi (GitHub + Google OAuth)
    layout.tsx            # Root layout (SessionWrapper, font)
    globals.css           # Global stiller
    api/
      graphql/route.ts    # Apollo Server GraphQL endpoint (auth context)
      auth/[...nextauth]/ # NextAuth.js API route
  components/
    Board.tsx             # DndContext + kolon layout
    KanbanColumn.tsx      # Tekil kolon (SortableContext)
    KanbanCard.tsx        # Tekil kart (useSortable)
    AddCardForm.tsx       # Yeni kart ekleme dialog
    CardDetailModal.tsx   # Kart detay / duzenleme dialog
    FilterBar.tsx         # Kart filtreleme ve arama
    Navbar.tsx            # Ust navigasyon (board switcher, sprint, members)
    StatsBar.tsx          # Alt istatistik bari
    BulkActionsBar.tsx    # Toplu secim islemleri
    KeyboardShortcuts.tsx # Klavye kisayollari
    SessionWrapper.tsx    # NextAuth SessionProvider wrapper
    analytics/
      AnalyticsDashboard.tsx  # Ana analytics sayfasi
      CompletedPerDay.tsx     # Bar chart
      CardsByMember.tsx       # Pie chart
      SprintBurndown.tsx      # Line chart
      StatCards.tsx            # Stat kartlari
    ui/                   # shadcn/ui primitives
  graphql/
    typeDefs.ts           # GraphQL schema
    resolvers.ts          # GraphQL resolvers (auth context destekli)
    auth.ts               # Auth helpers ve input validation
    cardOrder.ts          # Kart sirasini degistiren tek yer (transaction icinde)
    userLock.ts           # Hesap silme ile pano/uyelik vermenin yarismasini onler
    actionLimit.ts        # Kullanici basina islem limitleri
    resolvers/            # queries, mutations, board/invitation/accountMutations
    transaction.ts        # inTransaction: yayin ve log transaction'dan sonra
  lib/
    mongodb.ts            # Mongoose connection helper (cached)
    graphqlFetch.ts       # Lightweight GraphQL client (fetch-based)
    socket.ts             # Socket.io client singleton
    socketServer.ts       # Socket.io server (auth, oda uyeligi, limitler)
    realtime.ts           # GraphQL'den canli yayin, erisim iptali
    auth.ts               # NextAuth config (providers, callbacks)
    assignee.ts           # Assignee initials/color helpers
    sessionVersion.ts     # Oturum iptali: token ile User.sessionVersion karsilastirmasi
    rateLimit.ts          # In-memory rate limiter (GraphQL + Socket.io)
  models/
    Board.ts              # Mongoose Board model
    Column.ts             # Mongoose Column model
    Card.ts               # Mongoose Card model
    User.ts               # Mongoose User model
    Sprint.ts             # Mongoose Sprint model
    Invitation.ts         # Pano daveti (7 gun gecerli)
    Comment.ts            # Mongoose Comment model
  store/
    boardStore.ts         # Zustand store (GraphQL query strings + API + Socket.io)
  types/
    board.ts              # Card, Column, Priority tipleri
  proxy.ts                # NextAuth proxy (route korumasi, Next 16'da middleware yerine)
```

## Commands

```bash
npm run dev      # Custom server (Next.js + Socket.io, localhost:3000)
npm run dev:next # Sadece Next.js dev server (Socket.io yok)
npm run build    # Production build
npm run lint     # ESLint
npm run typecheck   # TypeScript
npm test            # Birim + yetki matrisi testleri (kendi gecici MongoDB'sini acar)
npm run test:server # dist/server.js'e karsi HTTP ve socket testleri (once build)
npm run test:e2e    # Playwright testleri (once build)
```

## Environment Variables

Copy `.env.example` to `.env.local` and fill in values.

```
MONGODB_URI=mongodb+srv://...
NEXTAUTH_URL=http://localhost:3000
NEXTAUTH_SECRET=...
GITHUB_CLIENT_ID=...
GITHUB_CLIENT_SECRET=...
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
TRUSTED_PROXY_HOPS=0       # production'da zorunlu, bkz. README
PORT=3000                  # optional, default 3000
GRAPHQL_RATE_LIMIT=120     # optional, requests/min per user/IP
```

---

## Development Phases

### PHASE 1 - Project Setup & Kanban Board UI [TAMAMLANDI]

- [x] Next.js 14 + TypeScript + Tailwind kurulumu
- [x] shadcn/ui kurulumu ve konfigurasyonu
- [x] @dnd-kit/core, @dnd-kit/sortable, @dnd-kit/utilities kurulumu
- [x] Zustand kurulumu
- [x] Card & Column TypeScript tipleri
- [x] Zustand store (moveCard, addCard, updateCard, deleteCard, toggleDarkMode)
- [x] 4 kolon: Backlog, In Progress, Review, Done
- [x] Kolon header: baslik + kart sayisi badge
- [x] Kart icerik: title, label badges, priority dot, due date, story points, assignee avatar
- [x] Kolonlar arasi drag-and-drop (DndContext + SortableContext)
- [x] Ayni kolon icinde siralama (reorder)
- [x] Drag animasyonu (150ms ease, DragOverlay)
- [x] "Add card" butonu - dialog ile inline form
- [x] Dark mode (varsayilan acik, toggle mevcut)
- [x] Navbar: logo, sprint badge, online avatarlar, view switcher
- [x] StatsBar: toplam kart, done, story points, progress bar, online indicator
- [x] Mock data ile tam calisan board (Phase 2'de GraphQL'e gecildi, mockData kaldirildi)
- [x] Responsive: yatay scroll (mobil), navbar collapse
- [x] UI primitives: Avatar, Badge, Dialog, Input, Select, Switch, Textarea, Tooltip

---

### PHASE 2 - GraphQL API + Real-time [TAMAMLANDI]

- [x] MongoDB Atlas baglantisi (Mongoose + connection helper)
- [x] Mongoose modelleri: Board, Column, Card, User
- [x] Apollo Server kurulumu (`/api/graphql` route)
- [x] GraphQL type definitions + resolvers
- [x] Frontend GraphQL client (graphqlFetch - fetch-based)
- [x] Zustand store API entegrasyonu
- [x] Optimistic UI: kart aninda hareket, arka planda mutation
- [x] Custom server (server.ts - Next.js + Socket.io tek port)
- [x] Socket.io server (board rooms, event broadcasting)
- [x] Socket.io client entegrasyonu (auto-join, event listeners)
- [x] Real-time sync: card-moved, card-created, card-updated, card-deleted
- [x] Board otomatik olusturma (ilk acilista board yoksa olustur)

---

### PHASE 3 - Authentication (NextAuth.js) [TAMAMLANDI]

- [x] NextAuth.js v4 kurulumu (JWT session strategy)
- [x] GitHub OAuth provider
- [x] Google OAuth provider
- [x] Kullanici otomatik olusturma (signIn callback ile MongoDB'ye kayit)
- [x] Middleware ile route korumasi (auth olmadan /login'e redirect)
- [x] /login sayfasi (dark theme, GitHub + Google butonlari)
- [x] SessionProvider wrapper (layout.tsx)
- [x] Navbar: kullanici avatari, isim, logout butonu
- [x] GraphQL context'e userId ekleme
- [x] createBoard'da gercek ownerId
- [x] boards query'de kullaniciya ozel filtreleme

---

### PHASE 4 - Analytics Sayfasi [TAMAMLANDI]

Navbar'daki "Analytics" butonuyla acilir (activeView state).

- [x] Recharts kurulumu
- [x] Bar chart: son 14 gunde tamamlanan kartlar (CompletedPerDay)
- [x] Pie chart: takim uyesine gore kart dagilimi (CardsByMember)
- [x] Line chart: sprint burndown - ideal vs remaining (SprintBurndown)
- [x] Stat kartlari: avg cycle time, velocity, on-time rate, completed (StatCards)
- [x] Analytics view switcher entegrasyonu (Navbar buton → activeView → AnalyticsDashboard)
- [x] Responsive layout (2x2 grid desktop, tek kolon mobile)

---

### PHASE 5+ - Collaboration & Productivity [TAMAMLANDI]

- [x] Multi-board destegi (board switcher, create board)
- [x] Uye davet/cikar (inviteMember, removeMember)
- [x] Sprint yonetimi (create, complete, active sprint)
- [x] Kart yorumlari (comments)
- [x] Kart detay modal (CardDetailModal)
- [x] Filtreleme ve arama (FilterBar)
- [x] Toplu secim ve islemler (BulkActionsBar)
- [x] Klavye kisayollari (KeyboardShortcuts)
- [x] Undo toast (soft delete restore)
- [x] Kolon ekleme/silme/yeniden adlandirma

---

## Conventions

- Component dosyalari PascalCase: `KanbanCard.tsx`
- Store dosyalari camelCase: `boardStore.ts`
- Type dosyalari camelCase: `board.ts`
- shadcn/ui bilesenleri `src/components/ui/` altinda
- Tum bilesenler `"use client"` directive kullanir (client-side interactivity)
- Tailwind dark mode: class-based (`dark:` prefix)
- Import alias: `@/` -> `src/`
- GraphQL: Apollo Server (backend), graphqlFetch + inline query strings in boardStore.ts (frontend)
- Real-time: Socket.io event-based. Olay adlari ve yukleri tek yerde: `src/types/realtime.ts`. Sunucu: `src/lib/socketServer.ts` + `realtime.ts`, istemci: `src/store/socketListeners.ts`
- Auth: NextAuth.js v4, JWT session, middleware route korumasi
