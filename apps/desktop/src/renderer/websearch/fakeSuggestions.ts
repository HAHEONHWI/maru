const chip = (query: string) =>
  `<a class="chip" href="https://www.google.com/search?q=${encodeURIComponent(query)}">${query}</a>`

export const FAKE_SUGGESTIONS_HTML = `<style>
.container{display:flex;align-items:center;padding:8px 12px;border-radius:8px;font:14px/20px sans-serif}
.mark{flex:none;width:18px;height:18px;margin-right:8px;border-radius:9px;font-weight:700;font-size:12px;line-height:18px;text-align:center}
.carousel{overflow:auto;white-space:nowrap;scrollbar-width:none}
.chip{display:inline-block;margin:0 4px;padding:5px 16px;border:1px solid;border-radius:16px;text-decoration:none}
@media (prefers-color-scheme:light){.container{background:#fafafa;box-shadow:0 0 0 1px #0000000f}.mark{background:#1f1f1f;color:#fff}.chip{background:#fff;border-color:#d2d2d2;color:#5e5e5e}}
@media (prefers-color-scheme:dark){.container{background:#1f1f1f;box-shadow:0 0 0 1px #ffffff26}.mark{background:#fff;color:#1f1f1f}.chip{background:#2c2c2c;border-color:#3c4043;color:#fff}}
</style><div class="container"><span class="mark">G</span><div class="carousel">${[
  'lakeside lodge offsite capacity',
  'team offsite venues near the lake',
  'lodge meeting room booking',
]
  .map(chip)
  .join('')}</div></div>`
