import sys
def svg(badge=True, scale=1.0, bg=True):
    # everything drawn on a 512 grid, then scaled about the centre (maskable needs ~80%)
    t = f'translate({256*(1-scale)} {256*(1-scale)}) scale({scale})'
    b = ''
    if badge:
        b = ('<circle cx="392" cy="130" r="58" fill="#dddcc9"/>'
             '<path d="M364 131 l20 20 l35 -38" fill="none" stroke="#002233" stroke-width="15" stroke-linecap="round" stroke-linejoin="round"/>')
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  {'<rect width="512" height="512" fill="#002233"/>' if bg else ''}
  <g transform="{t}">
   <g transform="translate(-10 14)">
    <path d="M286 270 C 266 205, 236 160, 196 156 C 166 153, 144 168, 128 190" fill="none" stroke="#C82053" stroke-width="40" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="336" cy="238" r="46" fill="#C82053"/>
    <path d="M86 304 C 170 262, 310 254, 424 286 C 330 284, 214 288, 86 304 Z" fill="#C82053"/>
    <g fill="none" stroke-linecap="round" stroke-width="22">
      <path d="M70 348 c 31 -23 62 -23 93 0 s 62 23 93 0 s 62 -23 93 0 s 62 23 93 0" stroke="#C82053"/>
      <path d="M101 402 c 31 -23 62 -23 93 0 s 62 23 93 0 s 62 -23 93 0" stroke="#dddcc9"/>
    </g>
   </g>
   {b}
  </g>
</svg>'''
if __name__ == "__main__":
    which = sys.argv[1]
    if which == "A": print(svg(badge=False))
    elif which == "B": print(svg(badge=True))
    elif which == "BM": print(svg(badge=True, scale=0.8))
    elif which == "AM": print(svg(badge=False, scale=0.8))
