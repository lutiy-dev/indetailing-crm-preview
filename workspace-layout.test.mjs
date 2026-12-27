import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
const css=readFileSync(new URL('./workspace.css',import.meta.url),'utf8'),html=readFileSync(new URL('./index.html',import.meta.url),'utf8'),main=readFileSync(new URL('./main.js',import.meta.url),'utf8');
test('desktop right navigation leaves the main workspace in column one even when collapsed',()=>{
 const desktop=css.slice(css.indexOf('@media(min-width:1050px)'));
 assert.match(desktop,/#workspaceLayout\{[^}]*grid-template-columns:minmax\(0,1fr\) 210px/);
 assert.match(desktop,/#workspaceLayout\.nav-collapsed\{grid-template-columns:minmax\(0,1fr\) 64px/);
 assert.match(desktop,/#workspaceNav\{[^}]*grid-column:2;grid-row:1/);
 assert.match(desktop,/#workspaceLayout>\.workspace-content\{grid-column:1;grid-row:1/);
 assert.match(css.slice(0,css.indexOf('@media(min-width:1050px)')),/#workspaceNavToggle\{display:none\}/);
 assert.match(html,/workspace.css\?v=2/);assert.match(main,/localStorage.getItem\('indetailing.crm.nav.collapsed'\)/);
});
test('desktop logout shares the sidebar but preserves mobile and training logout and existing handler',()=>{
 assert.match(html,/<button[^>]*id="workspaceLogout"[^>]*>/);
 assert.match(main,/workspaceLogout'\)\.onclick=\(\)=>\$\('logout'\)\.click\(\)/);
 assert.match(css,/#workspaceNav #workspaceLogout\{display:none\}/);
 assert.match(css,/#dashboard:has\(#workPanel:not\(\[hidden\]\)\) > \.toolbar > #logout\{display:none\}/);
 assert.match(css.slice(css.indexOf('@media(min-width:1050px)')),/#workspaceNav #workspaceLogout\{display:flex/);
});
