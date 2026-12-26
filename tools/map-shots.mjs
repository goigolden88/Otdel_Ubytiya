// node map.mjs name:players:quarter:WxH[:dark][:pick] …
import { launch } from './browser.mjs';
import { serve, openGame } from './play.mjs';
import { createParty, isMyTurn, playOn, openQuarter, waitsForMe, ME } from '../src/party.ts';
import { botMove } from '../src/rules/bots.ts';
import { act } from '../src/rules/game.ts';
const D='karta-shots/';
export function at(players, quarter, seed=7) {
  const { game, styles } = createParty(players, seed); let g = game;
  for (let i=0;i<4000 && !(g.quarter>=quarter && isMyTurn(g)) && g.ask;i++) g = act(g, botMove(g, g.ask.seat===ME?'mixed':styles[g.ask.seat-1]));
  return { game: g, styles, read: g.quarter };
}
const server=await serve(), b=await launch();
for (const job of process.argv.slice(2)) {
  const [name,p,q,wh,theme='light',pick='',seed="7"]=job.split(':'); const [w,h]=wh.split('x').map(Number), mobile=w<700;
  const ctx=await b.newContext();
  let st=null; if(/^\d+$/.test(seed)) st=at(+p,+q,+seed); else for(let i=1;i<3000&&!st;i++){const x=at(+p,+q,i); if(new Function('g','return '+seed.replaceAll(';',':'))(x.game)&&isMyTurn(x.game)){st=x;console.log(name,'seed',i);}}
  const value={kind:1,value:st};
  const page=await ctx.newPage({width:w,height:h,mobile,setup:(v)=>{ localStorage.setItem('ou_game',v); localStorage.setItem('ou_hints','{"seen":[],"off":true}'); },setupArg:JSON.stringify(value)});
  await page.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:theme},{name:'prefers-reduced-motion',value:'reduce'}]});
  await page.goto(server.url);
  await page.evaluate(()=>document.getElementById('resume').click());
  await new Promise(r=>setTimeout(r,350));
  if (process.env.FONT) await page.evaluate((f)=>{document.documentElement.style.fontFamily=f; dispatchEvent(new Event('resize'));},process.env.FONT);
  if (pick) await page.evaluate((s)=>{ for (const one of s.split('+')) document.querySelector(one).dispatchEvent(new MouseEvent('click',{bubbles:true})); },pick);
  await new Promise(r=>setTimeout(r,200));
  await page.screenshot(`${D}${name}.png`);
  const bad=await page.evaluate(()=>{const out=[];const k=document.querySelector('.map').getScreenCTM().a;
   for(const t of document.querySelectorAll('.map text')){const px=parseFloat(getComputedStyle(t).fontSize)*t.getScreenCTM().a/ Math.cos(Math.atan2(t.getScreenCTM().b,t.getScreenCTM().a)); if(px<11.95) out.push('мелко '+t.textContent+' '+px.toFixed(1));
     const b=t.getBoundingClientRect(); if(b.left<0||b.right>innerWidth) out.push('край '+t.textContent);}
   for(const t of document.querySelectorAll('.map .hit')){const b=t.getBoundingClientRect(); if(Math.min(b.width,b.height)<43.5) out.push('цель '+t.id+' '+b.width.toFixed(0)+'x'+b.height.toFixed(0));}
   for(const t of document.querySelectorAll('.field button')){const b=t.getBoundingClientRect(); if(b.width&&Math.min(b.width,b.height)<43.5) out.push('кнопка '+t.id+' '+b.width.toFixed(0)+'x'+b.height.toFixed(0)); if(t.scrollWidth>t.clientWidth+1) out.push('узко '+t.id);}
   const p=document.querySelector('.panel-body'); out.push('карта '+document.querySelector('.map-box').clientHeight+' лист '+p.clientHeight+'/'+p.scrollHeight); return out;});
  console.log(name, bad.join('; '));
  if (page.errors.length) console.log(name,page.errors.slice(0,3));
  await page.close();
}
await b.close(); server.close(); process.exit();
