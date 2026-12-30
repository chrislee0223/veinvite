import {expect,test,type Page} from '@playwright/test';
import {SUPPORTED_LOCALES} from '../../src/lib/i18n/locales';

const amount=(value:number)=>String(BigInt(value)*10n**18n);
const wallet='0x'+'1'.repeat(40);
const breakdown=(['onboarding','active','leader'] as const).map((category,i)=>
  ({category,baseClaimWei:amount(12000-i),xShareHeldWei:amount(1300)}));

async function answer(page:Page) {
  await page.route('**/api/rewards/multilevel/claims?*',route=>{
    const query=new URL(route.request().url()).searchParams;
    const panel=query.get('panel');
    const closes=new Date(Date.now()+864e5).toISOString();
    if(panel==='stats') return route.fulfill({json:{round:128,closes,poolState:'READY',qualified:false,
      levels:[1,2,3,4,5].map(depth=>({depth,total:1260,active:120,blocked:5,eligible:1200,estimate:amount(210)}))}});
    if(panel==='ranks') return route.fulfill({json:{round:128,rows:[{rank:1,id:query.get('country')==='1'?'AE':wallet,active:1350,invited:120,
      trophy:true,pending:true,total:amount(12000),onboarding:amount(9000),activity:amount(2000),leader:amount(1000)}]}});
    const offer={token:'t',amount:amount(1300),deadline:closes,checkAt:closes,link:'https://veinvite.vercel.app/s/abcdefghijklmnop?xp=t'};
    return route.fulfill({json:{rows:[],after:null,waiting:0,rounds:[
      {round:128,closes,base:amount(36000),state:'OPEN',breakdown,offers:[]},
      {round:126,closes,base:amount(36000),state:'RESERVED',arrived:true,breakdown,offers:[]},
      {round:127,closes,base:amount(36000),state:'CONFIRMED',breakdown,friends:{onboarding:120,direct:12,active:1350},
        offers:[{...offer,category:'round',state:'OFFERED'}]},
      {round:125,closes,base:amount(36000),state:'CONFIRMED',breakdown,offers:[{...offer,category:'round',state:'HOLDING',review:true}]},
      {round:124,closes,base:amount(36000),state:'CONFIRMED',breakdown,offers:[],
        shareResults:[{category:'round',amount:amount(1300),state:'RETURNED',reason:'EDITED'}]}]}});
  });
}

/** Text that leaves its box, or a word broken in the middle. Scrolling areas and shortened links are intended. */
const problems=(page:Page,locale:string)=>page.evaluate(language=>{
  const found:string[]=[];
  const spaced=!/^(ja|zh)/.test(language);
  const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
  for(let node=walker.nextNode();node;node=walker.nextNode()) {
    const text=node.textContent??'';
    const owner=node.parentElement;
    if(!text.trim()||!owner||/^(SCRIPT|STYLE)$/.test(owner.tagName)) continue;
    const range=document.createRange();
    range.selectNodeContents(node);
    const boxes=[...range.getClientRects()].filter(box=>box.width>1);
    if(!boxes.length) continue;
    const left=Math.min(...boxes.map(box=>box.left)),right=Math.max(...boxes.map(box=>box.right));
    for(let el:HTMLElement|null=owner;el;el=el.parentElement) {
      const style=getComputedStyle(el);
      if(/auto|scroll/.test(style.overflowX)||style.textOverflow==='ellipsis') break;
      const box=el.getBoundingClientRect();
      if(style.display!=='inline'&&(left<box.left-1.5||right>box.right+1.5)) {found.push('outside: '+text);break;}
    }
    if(spaced) for(const word of text.matchAll(/[^\s/–—-]{3,}/gu)) {
      if(/https?:|0x/.test(word[0])||/https?:/.test(text)) continue;
      range.setStart(node,word.index);range.setEnd(node,word.index+word[0].length);
      if(new Set([...range.getClientRects()].filter(box=>box.width>1).map(box=>Math.round(box.top/6))).size>1) found.push('broken word: '+word[0]);
    }
  }
  return found;
},locale);

// One test per language: all 29 in one test can outlast its time limit on a busy machine.
for(const scenario of ['reward-panels-v2','pool-states-v2','multilevel-claims']) for(const locale of SUPPORTED_LOCALES) {
  test('round reward wording fits a small phone / '+scenario+' / '+locale,async({page})=>{
    await page.setViewportSize({width:320,height:720});
    await answer(page);
    await page.goto('/qa/render?scenario='+scenario+'&locale='+locale);
    if(scenario==='reward-panels-v2') {
      await expect(page.locator('table')).toBeVisible();
      await expect(page.locator('dl').first()).toBeVisible();
      await page.locator('button[aria-pressed]').nth(3).click();
      await expect(page.locator('button[aria-pressed]').nth(3),locale).toHaveAttribute('aria-pressed','true');
      // The explanation stays closed until someone asks for it.
      await expect(page.getByRole('note')).toHaveCount(0);
      const info=page.locator('section button[aria-expanded]:has(svg)');
      await expect(info,locale).toBeVisible({timeout:15_000});
      await info.click();
      await expect(page.getByRole('note')).toBeVisible();
      // A row opens to show where its amount came from.
      await page.locator('td button[aria-expanded]').first().click();
      await expect(page.locator('td dl dt')).toHaveCount(3);
    } else if(scenario==='pool-states-v2') await expect(page.locator('details')).toHaveCount(6);
    else await expect(page.locator('#round-rewards article')).toHaveCount(5);
    await page.locator('details').evaluateAll(all=>all.forEach(item=>{item.removeAttribute('name');(item as HTMLDetailsElement).open=true;}));
    // This bare page sets neither the language nor the wrapper that the shared text rules look for.
    await page.evaluate(value=>{document.body.classList.add('appShell');document.documentElement.lang=value;document.documentElement.dir=/^(ar|arz|ur)$/.test(value)?'rtl':'ltr';},locale);
    expect(await problems(page,locale),locale).toEqual([]);
  });
}
