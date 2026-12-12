import {test,expect} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {account,wedding,navigate} from './helpers';
test('WCAG 2.1 AA audit, responsive layouts and keyboard help',async({page},testInfo)=>{
 test.setTimeout(240000);
 await page.goto('/login');
 await expect(page.getByLabel('Email address',{exact:true})).toBeVisible();
 const audit=async(name:string)=>{const result=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze();await testInfo.attach(name+'-axe',{body:JSON.stringify(result,null,2),contentType:'application/json'});expect.soft(result.violations,name+' accessibility violations').toEqual([]);await page.screenshot({path:testInfo.outputPath(name+'.png'),fullPage:true});};
 await audit('login');
 await account(page);await wedding(page);
 for(const theme of ['light','dark']){
  await page.evaluate(value=>{document.documentElement.dataset.theme=value;localStorage.setItem('wedding-planner-theme',value);},theme);
  for(const path of ['','events','guests','tasks','vendors','expenses','chat','reminders','reports','settings']){
   await navigate(page,path);await expect(page.getByText('Bringing the details together.')).toHaveCount(0);
   await expect(page.locator('main .spinner:visible')).toHaveCount(0);
   await audit(theme+'-'+(path||'overview'));
   expect.soft(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'Page must fit viewport').toBe(true);
  }
 }
 await page.getByRole('button',{name:'Keyboard shortcuts',exact:true}).click();
 await expect(page.getByRole('dialog',{name:'Keyboard shortcuts'})).toBeVisible();
 await page.keyboard.press('Escape');await expect(page.getByRole('dialog',{name:'Keyboard shortcuts'})).not.toBeVisible();
});
