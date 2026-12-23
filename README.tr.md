<div align="center">

# Synapse Studio

**Claude Code ile OpenAI Codex'in repolarınızda birlikte çalıştığı, kontrolün sizde olduğu yerel bir masaüstü stüdyosu.**

[![Lisans: Apache-2.0](https://img.shields.io/badge/lisans-Apache--2.0-blue.svg)](LICENSE)
![Platform](https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-lightgrey)
![Electron](https://img.shields.io/badge/Electron-45-47848f)
[![Katkılara açık](https://img.shields.io/badge/PR-memnuniyetle-brightgreen.svg)](CONTRIBUTING.md)

[English](README.md) · **Türkçe**

[Özellikler](#özellikler) · [Demo](#demo) · [Hızlı başlangıç](#hızlı-başlangıç) · [Bir görev nasıl ilerler](#bir-görev-nasıl-ilerler) · [Mimari](#mimari) · [Katkı](#katkı)

![Synapse Studio](docs/media/banner.svg)

</div>

Synapse Studio, tek bir geliştirici için VS Code tarzında bir çalışma alanıdır. Görevi siz yazarsınız; Claude Code
planlar, siz onaylarsınız, Claude yeni bir branch'te uygular, Codex review eder, Synapse testlerinizi çalıştırıp
kanıtı gösterir. Her şey kendi bilgisayarınızda, zaten kullandığınız resmi CLI'larla ve kendi aboneliklerinizle çalışır.

<p align="center"><img src="docs/screenshots/workbench-dark.png" alt="Synapse Studio workbench" width="100%"></p>

> **Durum:** erken aşamada, kullanılabilir ve hızla gelişiyor. Birincil hedef Apple Silicon'lı macOS; Windows ve
> Linux derlemeleri var ama daha az test edildi. Geri bildirim ve pull request'ler çok değerli.

## Özellikler

**Kod yazma**
- VS Code'un kendi editörü (Monaco): Dark+ ve Light+ renkleri, sekmeler, arama, çoklu imleç ve minimap. Kaydedilmemiş
  metin yeniden başlatmada kaybolmaz, kaydetme diskteki daha yeni değişikliklerin üzerine yazmaz.
- `⌘P` dosyaya gider, `⇧⌘P` komutları açar, `⌘J` reponuzda gerçek bir terminal açar.
- Kodu seçip `⌘K` ile değiştirtin ya da `⌘L` ile hakkında konuşun. Önerilen düzenleme editörde yan yana açılır, kabul
  eder ya da reddedersiniz.
- Herhangi bir mesajdan öncesine dönün: Claude'un değiştirdiği dosyalar geri alınır, sonradan sizin değiştirdikleriniz kalır.
- Değişen satırlara yorum yazıp hepsini birden gönderin. Dosyalar için `@` yazın; Claude çalışırken yazdıklarınız sıraya girer.

**Ajanlarla çalışma**
- Claude Code'daki gibi tek bir geliştiriciyle doğrudan sohbet: her düzenleme diff'iyle gösterilir ve onayınızı bekler.
  Sohbeti düzenlemeleri kabul eden moda ya da salt okunur plan moduna alabilir, sonucu Codex'e review ettirebilirsiniz.
- Uzmanlardan oluşan bir ekip: frontend, backend, mobil ve test. Plan ortak dosyası olmayan parçalara ayrıldığında en
  fazla dört Claude oturumu paralel çalışır, her biri yalnızca kendi dosyalarında.
- Plan → onay → uygulama → çapraz review → test; her adım Claude Code tarzı bir akışta görünür.
- Stratejiler: çapraz review (Claude uygular, Codex inceler), roller ters, arena (iki plan), tartışma ve uzlaşı.
- `/` menüsünden niyetler (sor, keşfet, planla, geliştir, hata ayıkla, review, çeviri, proje sağlığı…), hazır
  ayarlar (Eco, Dengeli, Kalite) ve 16 rol profili (mimar, frontend, güvenlik review…).

**Gerçek bir çalışma alanı**
- Etkinlik çubuğu; repolar, dosyalar ve görevlerle gezgin; VS Code renkleri ve Seti dosya ikonlarıyla editör;
  branch, görev durumu ve canlı kullanım limitlerini gösteren durum çubuğu.
- Repoları yerel klasörden ya da kendi `gh` CLI'nız üzerinden doğrudan GitHub hesabınızdan bağlayın.
- Altı koyu palet (Siyah, Modern, Cursor tarzı, Klasik, Sıcak, Gece mavisi) ve açık tema; Türkçe ve İngilizce arayüz.

**Yaptığınızı görün**
- Cihaz boyutlarında, iki locale yan yana, açık/koyu, görsel regresyonlu ve izole web önizlemeleri.
- SDK'larınızdan listelenen gerçek iOS Simülatörleri ve Android Emülatörleri; istek üzerine açılır, canlı
  gösterilir ve dev server'ınız içlerinde açılır.
- Expo, React Native ve Flutter projeleri simülatörde ya da emülatörde kendi uygulaması olarak açılır ve zaten çalışan
  Metro'nuza bağlanır. Uygulama yüklü değilse tek tıkla terminalinizde derlenir.
- **Ekrandan düzenle:** Simülatörde, emülatörde ya da web önizlemesinde bir yeri işaretleyip ne değişsin yazarsınız.
  Claude işaretli görüntüyü alır, dosyayı bulur ve düzenlemeden önce size sorar.
- Uygulama hata verince hata, kodunuzdaki yeriyle birlikte cihazın yanında görünür. Tek tıkla düzelttirirsiniz, her
  düzenleme yine onayınızı bekler. Loglar bilgisayarınızda kalır, yalnızca seçtiğiniz hata gönderilir.
- Karşılaştırıp not alabileceğiniz, D'de birleştirip göreve çevirebileceğiniz üç yapay zekâ prototipi (A, B, C).
- Önizleme ve cihazların H.264 MP4 kaydı; kaydetmeden önce gizlilik taraması yapılan PNG, PDF ve çevrimdışı HTML dışa aktarma.

**Projenizi tanıyın**
- Yazdıkça dosyalarda arama, ajanlar için kurallar, proje haritası (semboller, route'lar, şemalar, import'lar) ve
  yerelleştirme denetimi; her sonuç editörde açılır.
- Bütün ekibin gerçek görev olaylarıyla masalar arasında yürüdüğü piksel sanatı bir ofis.

## Demo

![Synapse Studio demo](docs/media/demo.gif)

[MP4 olarak izleyin](docs/media/demo.mp4). Diğer ekranlar:

| Plan onayı | Değişiklikler |
|---|---|
| ![Plan](docs/screenshots/plan.png) | ![Değişiklikler](docs/screenshots/changes.png) |
| **Seçili kodu değiştirtme** | **Editörde inceleme** |
| ![İstek](docs/screenshots/ask.png) | ![İnceleme](docs/screenshots/chat.png) |
| **Terminal** | **Ofis** |
| ![Terminal](docs/screenshots/terminal.png) | ![Ofis](docs/screenshots/office.png) |
| **Önizleme** | **Prototipler** |
| ![Önizleme](docs/screenshots/preview.png) | ![Prototipler](docs/screenshots/prototypes.png) |
| **Proje** | **Editör** |
| ![Proje](docs/screenshots/project.png) | ![Editör](docs/screenshots/editor.png) |

## İlkeler

- **Yerel ve tek kullanıcı.** Hesap, eşitleme, telemetri yok. Veriler işletim sistemi kullanıcınızın altında kalır.
- **Onayınız olmadan hiçbir şey değişmez.** Synapse repolarınızda commit, push, stash ya da reset yapmaz.
- **Kendi girişiniz.** Synapse resmi `claude` ve `codex` CLI'larını çalıştırır. Kimlik bilgilerini okumaz,
  saklamaz, iletmez; ajanlar API anahtarı içermeyen asgari bir ortamla çalışır.
- **Ücretli kullanım yok.** Ajanlar yalnızca dahil olan aboneliklerle çalışır (claude.ai girişi, ChatGPT girişi).
  API anahtarları ve bulut sağlayıcılar reddedilir; limitin %95'inde ya da ek ücret/kredi bildirildiğinde ajan durur.
- **Sınırlı ajanlar.** Yazma yalnızca seçili repolarda serbesttir (`.git` ve `.env` hariç), ajanların shell
  komutları engellenir ve repo ayar dosyaları hook ekleyemez. Terminal sizin
  kendi kabuğunuzdur, ajanlar ona erişemez.

## Hızlı başlangıç

Gerekenler: Node.js 22.13+, git ve abonelikle giriş yapılmış
[Claude Code](https://docs.anthropic.com/en/docs/claude-code) ya da [Codex CLI](https://github.com/openai/codex)'ten
en az biri. İsteğe bağlı: `gh` (GitHub), `ffmpeg` (MP4), Xcode ve Android SDK (cihazlar).

```bash
git clone https://github.com/berkcangumusisik/synapse-studio.git
cd synapse-studio
npm install
npm run dev
```

İlk açılışta dili seçin, bir repo bağlayın ve sohbet panelinde bir görev tarif edin.
`⌘P` dosyaya gider, `⇧⌘P` komutları açar, `⌘K` seçimi düzenletir, `⌘L` sohbete gider, `/` mod seçer.

Kurulum paketi için: `npm run package` (kendi imzalama kimliğinizi eklemezseniz imzasızdır).

## Bir görev nasıl ilerler

1. Görevi tarif edersiniz. Synapse gönderilecek context'i olduğu gibi gösterir: klasörler, prompt, yanıt dili, faturalama.
2. Claude salt okunur plan modunda planlar. Onaylar, değişiklik ister, yalnızca planı tutar ya da iptal edersiniz.
3. Her repo için ön kontrol yapılır, ardından bir `synapse/…` branch'i açılır.
4. Claude uygular. stdio üzerinden yanıtlanan bir `PreToolUse` hook'u yazmaya yalnızca seçili repolarda izin verir.
5. Codex diff'i salt okunur review eder ve yapılandırılmış bulgular döner; ciddi olanlar Claude'a geri gider (en çok iki tur).
6. Synapse her reponun test komutunu çalıştırıp çıktıyı gösterir. Değişiklikler incelemeniz için commit edilmeden kalır.

Ajanların kullandığı bir dosyayı başka biri ya da başka bir program değiştirirse görev duraklar; hiçbir şeyin üzerine yazılmaz.
Uygulama görevin ortasında kapanırsa görev aynı branch'te **Devam et** için bekler.

## Mimari

```
┌─────────────── Electron main ────────────────┐      ┌──── core (utility process) ────┐
│ pencere, menü, güvenlik, önizlemeler,        │◄────►│ SQLite, görev motoru,          │
│ cihazlar, kayıt, dışa aktarma, GitHub (gh)   │ IPC  │ ajan adaptörleri, git, index,  │
└──────────────────────▲───────────────────────┘      │ hafıza, prototipler, dev server│
                       │ tipli, izin listeli preload   └───────────▲───────────────────┘
┌──────────────────────┴───────────────────────┐                  │ yalnızca stdio
│ renderer (React): çalışma alanı, sohbet      │       claude -p (stream-json) · codex app-server
└──────────────────────────────────────────────┘
```

| Klasör | İçerik |
|---|---|
| `src/main` | Electron ana süreci: pencere, menü, güvenlik, önizlemeler, cihazlar, kayıt, dışa aktarma, GitHub |
| `src/core` | Yardımcı süreç: `node:sqlite`, görev motoru, Claude/Codex adaptörleri, git, index, hafıza |
| `src/preload` | Renderer'ın tek köprüsü: tipli, izin listeli API |
| `src/renderer` | React arayüzü: çalışma alanı, sohbet paneli, görünümler, ofis |
| `src/shared` | Tüm süreçlerin paylaştığı tipler ve çeviriler |
| `tests` | Birim (Vitest), uçtan uca (Playwright + Electron), sahte CLI'lar, isteğe bağlı gerçek testler |

Ajanlar yalnızca stdio ile konuşur; ağ dinleyicisi yoktur. Önizlemeler yalnızca loopback adreslerini ya da uygulamanın kendi klasörlerini yükler.

## Geliştirme

```bash
npm run dev          # canlı yenilemeli uygulama
npm run typecheck    # tüm süreçler için TypeScript
npm test             # birim testleri
npm run test:e2e     # derler, sonra Electron uçtan uca testleri (sahte ajanlar, görünmez pencereler)
npm run check:i18n   # Türkçe ve İngilizce anahtar ve yer tutucularda eşleşmeli
npm run demo:record  # README için demo videosunu ve ekran görüntülerini yeniden kaydeder
```

Testler hiçbir zaman gerçek bir ajana ulaşmaz: `tests/fakes` içindeki sahte `claude` ve `codex` kapalı bir `PATH`
üzerindedir ve her test geçici bir veri klasörü kullanır (`SYNAPSE_USER_DATA`). Gerçek araç kullanan isteğe bağlı
kontroller: `npm run smoke:real` (aboneliğinizden biraz harcar) ve `npm run test:devices` (bir simülatör ve emülatör açar).

## Katkı

Her boyutta katkıya açığız: hata bildirimleri, çeviriler, dokümantasyon, yeni görünümler, yeni ajan adaptörleri.

- Kurulum, proje kuralları ve özellik ekleme için [CONTRIBUTING.md](CONTRIBUTING.md) dosyasını okuyun.
- `good first issue` ya da `help wanted` etiketli issue'lara bakın veya önce fikrinizi tartışmak için bir issue açın.
- Lütfen [Davranış Kuralları](CODE_OF_CONDUCT.md)'na uyun. Güvenlik sorunlarını gizli bildirin: [SECURITY.md](SECURITY.md).
- Türkçe issue ve pull request'ler de memnuniyetle karşılanır.

Yol haritasındaki fikirler: diff'lere satır içi yorum, bütçe ve zaman aşımı ayarları, tam editör (CodeMirror),
xterm.js terminal, Tree-sitter tabanlı proje haritası, daha fazla ajan CLI'ı (Gemini, Cursor), imzalı derlemeler,
daha iyi Windows/Linux desteği.

## Gizlilik

Her şey işletim sistemi kullanıcı hesabınızın altında saklanır. O hesaba giriş yapabilen herkes bu dosyaları
okuyabilir; yerel depolama aynı hesabı paylaşan kişileri birbirinden ayırmaz.

## Lisans

[Apache Lisansı 2.0](LICENSE). Üçüncü taraf bildirimleri [NOTICE](NOTICE) dosyasındadır.

Claude, Anthropic'in; OpenAI, ChatGPT ve Codex, OpenAI'nin; GitHub, GitHub, Inc.'in ticari markalarıdır. Bu markalar
yalnızca Synapse'in birlikte çalıştığı araçları belirtmek için kullanılır. Bu proje bağımsızdır; bu şirketlerle bağlı
değildir ve onlar tarafından onaylanmamıştır.
