// Builds the sample PDFs used by the tests. Run with: npx electron scripts/make-samples.mjs [name ...]
import { app, BrowserWindow } from 'electron'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'tests', 'samples')

const EN = 'The press moved slowly at first, and every sheet carried two pages that would only meet once the paper was folded. '
const AR = 'كانت المطبعة تتحرك ببطء في البداية، وكل ورقة تحمل صفحتين لا تلتقيان إلا بعد طي الورق. '

const page = (body, css = '', attrs = 'lang="en"') => `<!doctype html><html ${attrs}><head><meta charset="utf-8"><style>
@page { size: A4; margin: 0 } * { box-sizing: border-box; print-color-adjust: exact }
body { margin: 0; font: 13pt/1.6 Georgia, serif } section { height: 296.5mm; padding: 25mm; break-after: page; overflow: hidden; position: relative }
section:last-child { break-after: auto } h1 { font-size: 26pt } .n { position: absolute; bottom: 12mm; left: 0; right: 0; text-align: center }
${css}</style></head><body>${body}</body></html>`

const book = (count, text, heading, digits) => Array.from({ length: count }, (_, i) =>
  `<section><h1>${heading} ${digits(i + 1)}</h1><p>${text.repeat(7)}</p><p>${text.repeat(6)}</p><div class="n">${digits(i + 1)}</div></section>`).join('')

const photo = `<svg width="0" height="0"></svg><canvas id="photo" width="600" height="360"></canvas>
<script>{const c=document.getElementById('photo'),x=c.getContext('2d'),d=x.createImageData(600,360);
for(let i=0;i<360;i++)for(let j=0;j<600;j++){const k=(i*600+j)*4,v=60+70*Math.sin(j/45)+60*Math.cos(i/33)+25*Math.sin((i*j)/900);
d.data[k]=v+50;d.data[k+1]=v+15;d.data[k+2]=v-20;d.data[k+3]=255}x.putImageData(d,0,0)}</script>`

const shot = `<canvas id="shot" width="900" height="300" style="width:150mm"></canvas>
<script>{const x=document.getElementById('shot').getContext('2d');x.fillStyle='#1e1e2e';x.fillRect(0,0,900,300);x.font='26px Menlo';
['$ npm run build','vite building for production...','42 modules transformed.','built in 1.24s'].forEach((t,i)=>{x.fillStyle=['#a6e3a1','#cdd6f4','#f9e2af','#89b4fa'][i];x.fillText(t,30,60+i*58)})}</script>`

const code = `<pre><span class="k">def</span> <span class="f">impose</span>(pages, sheets):
    <span class="c"># two pages per side</span>
    <span class="k">for</span> i <span class="k">in</span> range(sheets):
        left = pages[<span class="s">-2</span> * i]
        <span class="k">yield</span> left, <span class="s">"right"</span></pre>`
const codeCss = `pre { background:#1e1e1e; color:#d4d4d4; padding:14pt; border-radius:6px; font:11pt/1.5 Menlo, monospace }
.k{color:#569cd6}.f{color:#dcdcaa}.c{color:#6a9955}.s{color:#ce9178} .dark{background:#111;color:#eee}`

const samples = {
  english: page(book(10, EN, 'Chapter', String)),
  arabic: page(book(10, AR, 'الفصل', (n) => n.toLocaleString('ar-EG')), 'body{font-family:"Geeza Pro","Damascus",serif}', 'lang="ar" dir="rtl"'),
  code: page(`<section><h1>Dark code</h1><p>${EN.repeat(3)}</p>${code}<p>${EN.repeat(2)}</p></section>
<section class="dark"><h1>Dark page</h1><p>${EN.repeat(6)}</p>${code}</section>`, codeCss),
  images: page(`<section><h1>Pictures</h1><p>${EN.repeat(2)}</p>${photo}<p>${EN}</p>${shot}</section>`),
  gradient: page(`<section><h1>Gradient</h1><p>${EN.repeat(2)}</p><div class="g">White text on a dark gradient</div><p>${EN.repeat(3)}</p></section>`,
    '.g{background:linear-gradient(90deg,#0b1026,#3a1c71);color:#fff;padding:30pt;font-size:18pt}')
}

samples.framed = page(`<section class="frame"><h1><u>Framed page</u></h1><p>${EN.repeat(2)}</p>${photo}<p>First after. ${EN}</p>
<div class="box"><p>Box one. ${EN}</p><p>Box two. ${EN}</p><p>Box three. ${EN}</p></div><p>Last on page. ${EN}</p></section>`,
  `section.frame{height:280mm;margin:8mm 10mm 0;padding:10mm 12mm;border:0 solid #000;border-width:0 3px;background:#fff}
   canvas{height:60mm} .box{background:#eef1f3;border:1px solid #8a949b;padding:4mm 6mm} .box p{margin:3mm 0}`)

async function render(html, options = {}) {
  const win = new BrowserWindow({ show: false, width: 900, height: 1273, webPreferences: { offscreen: true } })
  await win.loadURL('data:text/html;charset=utf-8;base64,' + Buffer.from(html).toString('base64'))
  await win.webContents.executeJavaScript('document.fonts.ready.then(() => 1)')
  const result = options.image
    ? (await win.webContents.capturePage()).toJPEG(88).toString('base64')
    : await win.webContents.printToPDF({ preferCSSPageSize: true, printBackground: true })
  win.destroy()
  return result
}

app.whenReady().then(async () => {
  await mkdir(outDir, { recursive: true })
  const save = async (name, html) => writeFile(join(outDir, `${name}.pdf`), await render(html))
  // A scan is a page whose only content is one full-page picture.
  const scan = async () => {
    const jpeg = await render(samples.code.replace('<section class="dark">', '<section hidden>'), { image: true })
    await save('scanned', page(`<section style="padding:0"><img src="data:image/jpeg;base64,${jpeg}" style="width:210mm;height:296mm"></section>`))
  }
  const wanted = process.argv.slice(2).filter((name) => /^[a-z]+$/.test(name))
  const chosen = (name) => !wanted.length || wanted.includes(name)
  await Promise.all([...Object.entries(samples).filter(([name]) => chosen(name)).map(([name, html]) => save(name, html)), ...(chosen('scanned') ? [scan()] : [])])
  app.quit()
}).catch((error) => { console.error(error); app.exit(1) })
