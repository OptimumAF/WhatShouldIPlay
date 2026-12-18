import { expect } from "@playwright/test";
import assert from "node:assert/strict";

export async function runCouchJourney({page,state,shot,check,observe,nav,pool,button,mark}) {
  // A page-scoped JavaScript mock exercises this WebView's real gamepad polling
  // and focus handling. It installs no controller driver, OS event or hotkey.
  await page.evaluate(()=>{
    const descriptors=[
      [navigator,"getGamepads",Object.getOwnPropertyDescriptor(navigator,"getGamepads")],
      [document,"hasFocus",Object.getOwnPropertyDescriptor(document,"hasFocus")],
      [document,"visibilityState",Object.getOwnPropertyDescriptor(document,"visibilityState")]
    ];
    const controls={available:false,connected:false,active:true,visible:true,buttons:Array(16).fill(false),axes:[0,0,0,0]};
    window.__wsipTestController=controls;
    Object.defineProperty(navigator,"getGamepads",{configurable:true,value:()=>{
      if(!controls.available) throw Error("Simulated unavailable Gamepad API");
      if(!controls.connected) return [];
      return [{index:0,id:"Synthetic standard pad",connected:true,mapping:"standard",axes:controls.axes.slice(),
        buttons:controls.buttons.map(pressed=>({pressed,value:pressed?1:0,touched:pressed}))}];
    }});
    Object.defineProperty(document,"hasFocus",{configurable:true,value:()=>controls.active});
    Object.defineProperty(document,"visibilityState",{configurable:true,get:()=>controls.visible?"visible":"hidden"});
    window.__wsipRestoreTestController=()=>{
      for(const [object,key,descriptor] of descriptors) {
        if(descriptor) Object.defineProperty(object,key,descriptor); else delete object[key];
      }
      delete window.__wsipTestController;delete window.__wsipRestoreTestController;
    };
  });
  const mock=changes=>page.evaluate(values=>Object.assign(window.__wsipTestController,values),changes);
  const pad=async(index,pressed)=>page.evaluate(([buttonIndex,value])=>{window.__wsipTestController.buttons[buttonIndex]=value;},[index,pressed]);
  const frame=()=>page.waitForTimeout(200);
  const pulse=async index=>{await pad(index,true);await frame();await pad(index,false);await frame();};
  const layout=page.locator(".layout");
  const pick=page.locator("[data-couch-pick]");
  const controller=page.locator("[data-couch-controller]");
  const result=page.getByRole("region",{name:"Chosen game result"});
  const viewport=()=>page.evaluate(()=>({width:innerWidth,height:innerHeight}));
  const focusVisible=async name=>{
    const focus=await page.evaluate(()=>{
      const element=document.activeElement;
      const box=element?.getBoundingClientRect();
      const styles=element&&getComputedStyle(element);
      return {name:element?.getAttribute("aria-label")||element?.textContent?.trim().slice(0,80),
        outline:styles?.outlineStyle,width:parseFloat(styles?.outlineWidth??"0"),
        rect:box&&{left:box.left,right:box.right,top:box.top,bottom:box.bottom},
        viewport:{width:innerWidth,height:innerHeight}};
    });
    if(!focus.rect||focus.outline==="none"||focus.width<2||focus.rect.top<0||focus.rect.bottom>focus.viewport.height+2||
      focus.rect.left<0||focus.rect.right>focus.viewport.width+2) observe(name,focus,"visible in-viewport focus ring");
  };
  const expectNoNewPick=async count=>{await page.waitForTimeout(900);assert.equal(state().history.length,count);};
  const returnFocus=async(target,interaction)=>{
    try {await expect(target).toBeFocused({timeout:1500});}
    catch {
      observe(interaction,await page.evaluate(()=>({tag:document.activeElement?.tagName,
        label:document.activeElement?.getAttribute("aria-label"),text:document.activeElement?.textContent?.trim().slice(0,100)})),
        "focus returns to the details trigger");
      // Retain the failure as an observation while recovering the test path.
      await target.focus();
    }
  };
  const enter=async()=>{await button("Couch mode").click();await expect(layout).toHaveAttribute("data-couch","true");};
  const backKeepsCouch=async()=>{await expect(layout).toHaveAttribute("data-couch","true");};
  const before=state();
  let savedSettings;
  const beforeWindow=await viewport();
  try {
    await mark("couch keyboard and fullscreen");
    await pool(4); await enter();
    await expect(controller).toContainText("Controller API unavailable");
    await expect(pick).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(button("Instant pick")).toBeFocused();
    await focusVisible("keyboard spatial focus ring");
    const fullWindow=await viewport();
    if(fullWindow.width<=beforeWindow.width&&fullWindow.height<=beforeWindow.height)
      observe("native fullscreen dimensions",{beforeWindow,fullWindow},"fullscreen content grows from normal window");
    await shot("couch-keyboard-focus");
    await page.keyboard.down("Enter");await page.keyboard.down("Enter");await page.keyboard.down("Enter");
    await expect.poll(()=>state().history.length).toBe(1);
    savedSettings=state().settings;
    await page.keyboard.up("Enter");
    await expectNoNewPick(1);
    await expect(result).toBeVisible();
    await expect(result).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(result.getByRole("button",{name:"Close result",exact:true})).toBeFocused();
    await focusVisible("receipt keyboard enters close action");
    await shot("couch-keyboard-receipt",result.getByRole("button",{name:"Close result",exact:true}));
    await page.keyboard.press("Escape");
    await expect(result).toHaveCount(0);await backKeepsCouch();await expect(pick).toBeFocused();
    check("fullscreen opt-in, unavailable API fallback, spatial keyboard, held Enter one receipt, Escape closes receipt and restores focus");
    await mark("mock standard pad reconnect and inactive gate");
    await mock({available:true,connected:false});
    await expect(controller).toContainText("No standard controller detected");
    await pad(0,true); await mock({connected:true});
    await expect(controller).toContainText("Standard controller connected");
    await expectNoNewPick(1);await pad(0,false);await frame();
    await pad(15,true);await expect(button("Instant pick")).toBeFocused();await frame();
    await expect(button("Instant pick")).toBeFocused();await pad(15,false);await frame();
    await focusVisible("gamepad directional focus ring");
    await mock({axes:[-0.9,0,0,0]});await expect(pick).toBeFocused();await frame();await expect(pick).toBeFocused();
    await mock({axes:[0,0,0,0]});await frame();
    await mock({active:false,visible:false});await pad(0,true);await expectNoNewPick(1);
    await mock({active:true,visible:true});await expectNoNewPick(1);
    await pad(0,false);await frame();
    await pad(0,true);await expect.poll(()=>state().history.length).toBe(2);
    await expectNoNewPick(2);await pad(0,false);await frame();
    await expect(result).toBeVisible();await expect(result).toBeFocused();
    await shot("couch-gamepad-receipt",result);
    await pad(1,true);await expect(result).toHaveCount(0);await backKeepsCouch();await expect(pick).toBeFocused();
    await frame();await backKeepsCouch();await pad(1,false);await frame();
    check("mock D-pad/stick navigation, disconnected/reconnected controller, held A and inactive input do not draw; release/repress draws once; held B closes receipt once");
    await mark("mock controller modal confinement");
    await nav("Library").focus();await page.keyboard.press("Enter");
    await expect(nav("Library")).toHaveAttribute("aria-current","page");
    const detailTrigger=page.locator(".catalog-row").first().getByRole("button",{name:/Details for/});
    await detailTrigger.focus();await pulse(0);
    const dialog=page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    const close=dialog.getByRole("button",{name:"Close details",exact:true});
    await expect(close).toBeFocused();
    for(const direction of [13,15,12,14]) {
      await pulse(direction);
      assert(await dialog.evaluate(element=>element.contains(document.activeElement)),"Directional focus must remain in open detail dialog.");
    }
    await focusVisible("modal controller focus");
    await shot("couch-detail-dialog",dialog);
    await pad(1,true);await expect(dialog).toHaveCount(0);await backKeepsCouch();
    await returnFocus(detailTrigger,"controller B detail focus return");
    await frame();await backKeepsCouch();await pad(1,false);await frame();
    await page.keyboard.press("Enter");await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");await expect(dialog).toHaveCount(0);await backKeepsCouch();
    await returnFocus(detailTrigger,"keyboard Escape detail focus return");
    check("controller directions remain confined in details dialog; B and keyboard Escape close only details; focus return checked");
    await mock({connected:false});await expect(controller).toContainText("No standard controller detected");
    await page.keyboard.press("Escape");
    await expect(layout).toHaveAttribute("data-couch","false");
    await expect(controller).toHaveCount(0);
    await expect.poll(async()=>{const now=await viewport();return Math.abs(now.width-beforeWindow.width)<=2&&Math.abs(now.height-beforeWindow.height)<=2;}).toBe(true);
    await shot("couch-normal-window-restored");
    assert.deepEqual(state().manual_records,before.manual_records);
    assert.deepEqual(state().settings,savedSettings);
    assert.equal(state().history.length,2);
    check("disconnect leaves keyboard exit available, normal window dimensions and original library/settings restored");
    await mark("review-only synthetic launch cancellation");
    // The only approved scan root is the test-controlled fixture. Never press
    // the confirm-and-open button or request any external protocol.
    const scan=page.getByRole("heading",{name:"Local scan",exact:true});
    await expect(scan).toBeVisible();
    await button("Scan approved folders").click();
    await expect(button("Apply selected candidates")).toBeVisible({timeout:15000});
    await button("Apply selected candidates").click();
    await expect(page.locator(".native-library-catalog")).toContainText("Synthetic Couch Launch Candidate");
    await button("Manual: ON").click();
    await button("Local candidates: OFF").click();
    await nav("Tonight").click();await pool(1);
    await enter();await expect(pick).toBeFocused();
    await mock({connected:true});await expect(controller).toContainText("Standard controller connected");
    await frame();await pulse(0);await expect.poll(()=>state().history.length).toBe(3);
    await expect(result).toContainText("Synthetic Couch Launch Candidate");
    await button("Review Steam launch").click();
    await expect(button("Confirm and open Steam")).toBeVisible();
    await button("Cancel launch").focus();
    await shot("couch-synthetic-launch-review",button("Cancel launch"));
    await pulse(1);
    await expect(button("Confirm and open Steam")).toHaveCount(0);await expect(result).toBeVisible();await backKeepsCouch();
    if(!await result.evaluate(element=>element.contains(document.activeElement))){
      observe("pending launch cancellation focus",await page.evaluate(()=>({tag:document.activeElement?.tagName,
        text:document.activeElement?.textContent?.trim().slice(0,100)})),"focus stays within receipt");
      await result.focus();
    }
    await pulse(1);await expect(result).toHaveCount(0);await backKeepsCouch();
    await pulse(1);await expect(layout).toHaveAttribute("data-couch","false");
    await expect(controller).toHaveCount(0);
    assert.equal(state().history.length,3);
    check("review-only synthetic Steam launch: B cancels pending confirmation, then closes receipt, then exits couch; no protocol dispatch");
  } finally {
    await page.evaluate(()=>window.__wsipRestoreTestController?.());
  }
}
