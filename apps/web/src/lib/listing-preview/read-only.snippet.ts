/**
 * @file read-only.snippet.ts
 * @description Inline script that keeps a listing preview read-only (HOS-354).
 *
 * The preview renders the real detail page, whose islands may send things on their own
 * (views, favorites, a form). While the document on screen is a preview, every request
 * that is not a read is refused in the browser, so nothing is written and nothing is
 * counted, whatever island is added to the page later.
 *
 * Leaving the preview is always a full page load. With a client-side navigation, Back would
 * bring the preview into a window where Sentry and the session recorder already run, and
 * both record the URL, which carries the secret token.
 */

/** Attribute of the preview band, which marks a document as a preview. */
export const LISTING_PREVIEW_ATTRIBUTE = 'data-listing-preview' as const;

/** Runs before any other script of the page. */
export const LISTING_PREVIEW_READ_ONLY_SNIPPET = `(function(){
if(window.__listingPreviewReadOnly)return;
window.__listingPreviewReadOnly=true;
var on=function(){return document.querySelector('[${LISTING_PREVIEW_ATTRIBUTE}]')!==null};
var isRead=function(m){m=String(m||'GET').toUpperCase();return m==='GET'||m==='HEAD'||m==='OPTIONS'};
var realFetch=window.fetch;
window.fetch=function(input,init){
var method=(init&&init.method)||(input&&typeof input==='object'&&input.method);
if(!isRead(method)&&on())return Promise.reject(new TypeError('Listing preview is read-only'));
return realFetch.apply(this,arguments)};
var realBeacon=navigator.sendBeacon;
if(realBeacon)navigator.sendBeacon=function(){return on()?false:realBeacon.apply(navigator,arguments)};
var realOpen=XMLHttpRequest.prototype.open;
XMLHttpRequest.prototype.open=function(method){
if(!isRead(method)&&on())throw new TypeError('Listing preview is read-only');
return realOpen.apply(this,arguments)};
document.addEventListener('astro:before-preparation',function(e){
if(!on()||!e.to)return;
e.preventDefault();
location.assign(e.to.href)});
})();`;
