'use strict';
// The phone intro itself (loaded by intro.js on phones only): the Ceylon Dusk opening film redrawn as live shapes, so its dark
// background can melt into the page while the logo stays. 0-1 s dark; 1-2.5 s background turns into the shop's colour;
// until 3.2 s symbol and name rest; then the name fades where it is, and only the symbol glides into the header as the shop appears.
// With loop=true (the waiting page, server/services/waiting.js) it plays again and again and never leaves.
window.CDIntro = function (box, leave, loop) {
  var LETTERS = ['M418.1 900.8Q410.8 900.8 405.1 897.2Q399.4 893.6 396.2 887.1Q392.9 880.5 392.9 871.5Q392.9 862.5 396.2 855.9Q399.4 849.4 405.1 845.8Q410.8 842.2 418.1 842.2Q422.4 842.2 426.2 843.5Q430 844.8 433 847.2Q436.1 849.5 438.2 853Q440.2 856.5 441 860.8H434.1Q433.5 857.8 432 855.6Q430.4 853.3 428.3 851.8Q426.1 850.2 423.5 849.4Q420.9 848.7 418.1 848.7Q412.9 848.7 408.7 851.3Q404.5 853.9 402 859Q399.6 864.1 399.6 871.5Q399.6 878.9 402 884Q404.5 889.1 408.7 891.7Q412.9 894.3 418.1 894.3Q420.9 894.3 423.5 893.6Q426.1 892.8 428.3 891.2Q430.4 889.7 432 887.4Q433.5 885.2 434.1 882.2H441Q440.2 886.6 438.2 890Q436.1 893.5 433 895.8Q430 898.2 426.2 899.5Q422.4 900.8 418.1 900.8Z', 'M448.5 900V843H482.9V849.1H455.3V868.2H481.1V874.3H455.3V893.9H483.3V900Z', 'M486.7 843H494.6L510.4 869.6H511.1L526.9 843H534.8L514.2 876.5V900H507.3V876.5Z', 'M540 900V843H546.9V893.9H573.5V900Z', 'M603.4 900.8Q596.2 900.8 590.5 897.2Q584.8 893.6 581.5 887.1Q578.2 880.5 578.2 871.5Q578.2 862.5 581.5 855.9Q584.8 849.4 590.5 845.8Q596.2 842.2 603.4 842.2Q610.7 842.2 616.4 845.8Q622.1 849.4 625.3 855.9Q628.6 862.5 628.6 871.5Q628.6 880.5 625.3 887.1Q622.1 893.6 616.4 897.2Q610.7 900.8 603.4 900.8ZM603.4 894.3Q608.6 894.3 612.8 891.7Q617 889.1 619.4 884Q621.9 878.9 621.9 871.5Q621.9 864.1 619.4 859Q617 853.9 612.8 851.3Q608.6 848.7 603.4 848.7Q598.3 848.7 594.1 851.3Q589.9 853.9 587.4 859Q584.9 864.1 584.9 871.5Q584.9 878.9 587.4 884Q589.9 889.1 594.1 891.7Q598.3 894.3 603.4 894.3Z', 'M681.7 843V900H674.9L643.9 855.2H643.3V900H636.4V843H643.1L674.3 887.8H674.9V843Z', 'M727.8 900H714.1V893.9H727.3Q734.4 893.9 739.1 891.2Q743.7 888.4 746 883.4Q748.3 878.3 748.3 871.4Q748.3 864.5 746 859.5Q743.8 854.5 739.3 851.8Q734.8 849.1 728.1 849.1H713.8V843H728.6Q736.9 843 742.8 846.4Q748.7 849.8 751.8 856.2Q755 862.5 755 871.4Q755 880.3 751.8 886.7Q748.6 893.1 742.5 896.6Q736.5 900 727.8 900ZM717.1 843V900H710.2V843Z', 'M800.3 843H807.1V880.7Q807.1 886.6 804.4 891.1Q801.7 895.7 796.7 898.4Q791.7 901 785 901Q778.3 901 773.3 898.4Q768.4 895.7 765.6 891.1Q762.8 886.6 762.8 880.7V843H769.7V880.2Q769.7 884.4 771.6 887.6Q773.4 890.9 776.8 892.7Q780.3 894.6 785 894.6Q789.8 894.6 793.2 892.7Q796.6 890.9 798.4 887.6Q800.3 884.4 800.3 880.2Z', 'M835.3 901Q829.2 901 824.7 899Q820.2 897.1 817.7 893.5Q815.1 890 814.8 885.3H821.9Q822.2 888.5 824.1 890.6Q826 892.7 828.9 893.8Q831.9 894.8 835.3 894.8Q839.2 894.8 842.4 893.5Q845.5 892.2 847.4 889.9Q849.2 887.5 849.2 884.4Q849.2 881.6 847.6 879.8Q846 878 843.4 876.9Q840.8 875.8 837.8 875L830.9 873Q824.2 871.1 820.3 867.5Q816.4 863.9 816.4 858.1Q816.4 853.4 819 849.8Q821.6 846.2 826 844.2Q830.4 842.2 835.8 842.2Q841.3 842.2 845.6 844.2Q849.9 846.2 852.4 849.6Q855 852.9 855.1 857.2H848.4Q847.9 853 844.3 850.7Q840.8 848.4 835.6 848.4Q831.9 848.4 829 849.6Q826.2 850.8 824.6 852.9Q823.1 855.1 823.1 857.8Q823.1 860.9 824.9 862.7Q826.8 864.6 829.4 865.6Q832 866.6 834.1 867.3L839.8 868.9Q842 869.5 844.8 870.5Q847.5 871.5 850 873.3Q852.6 875.1 854.2 877.8Q855.9 880.5 855.9 884.5Q855.9 889.1 853.5 892.9Q851.1 896.6 846.5 898.8Q841.9 901 835.3 901Z', 'M863.5 900V843H870.4V871.3H871.1L896.7 843H905.7L881.8 868.7L905.7 900H897.3L877.5 873.5L870.4 881.6V900Z'];
  // silver on the dark ground; the same shapes in charcoal take over while the ground turns to ivory
  var defs = '<defs><linearGradient id="ig" gradientUnits="userSpaceOnUse" x1="540" y1="560" x2="765" y2="750"><stop offset="0" stop-color="#cbc7c0"/><stop offset="0.22" stop-color="#bdb8b1"/><stop offset="0.45" stop-color="#a9a49d"/><stop offset="0.68" stop-color="#c9c5be"/><stop offset="0.9" stop-color="#eceae3"/><stop offset="1" stop-color="#d6d3cc"/></linearGradient><clipPath id="ic"><path d="M629 576A78 78 0 0 1 629 732Z"/></clipPath></defs>';
  var open = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="90 517 1106 434" ';
  box.insertAdjacentHTML('beforeend', '<div class="lt"></div><div class="st">'
    + open + 'class="mk">' + defs
    + '<path class="dr" fill="#C3AE93" d="M648 -14C652 -4 659 3 659 11A11 11 0 0 1 637 11C637 3 644 -4 648 -14Z"/>'
    + '<g fill="none" stroke="url(#ig)" stroke-width="26"><path class="c1" pathLength="100" d="M648.00 772.00A118 118 0 1 1 754.51 603.20"/><path class="c2" pathLength="100" d="M648.00 772.00A118 118 0 0 0 754.51 704.80"/></g>'
    + '<g clip-path="url(#ic)"><path class="lq" fill="url(#ig)" d="M540 576q22 -14 44 0t44 0t44 0t44 0t44 0V760H540Z"/></g>'
    + '<g class="ck" opacity="0"><path fill="none" stroke="#23211C" stroke-width="26" d="M754.51 603.20A118 118 0 1 0 754.51 704.80"/><path fill="#23211C" d="M629 576A78 78 0 0 1 629 732Z"/></g></svg>'
    + open + 'class="wd"><g fill="#23211C" fill-rule="evenodd">' + LETTERS.map(function (d) { return '<path d="' + d + '"/>'; }).join('') + '</g></svg></div>');
  var q = function (s) { return box.querySelector(s); }, mk = q('.mk'), wd = q('.wd'), lt = q('.lt'), gone = false;
  var go = function (el, frames, at, ms, ease) { return el.animate(frames, { delay: at, duration: ms, easing: ease || 'linear', fill: 'both' }); };
  // the drop falls and becomes the ring
  go(q('.dr'), [{ transform: 'translateY(258px)' }, { transform: 'translateY(764px)' }], 40, 390, 'cubic-bezier(.55,0,.9,.6)');
  go(q('.dr'), [{ opacity: 1 }, { opacity: 0 }], 400, 40);
  [['.c1', 1], ['.c2', 1]].forEach(function (c) { var e = q(c[0]); e.style.strokeDasharray = '100 200'; go(e, [{ strokeDashoffset: 100 }, { strokeDashoffset: 0 }], 410, 640, 'cubic-bezier(.45,.05,.25,1)'); go(e, [{ opacity: 0 }, { opacity: 1 }], 405, 10); });
  // the half circle fills like liquid
  go(q('.lq'), [{ transform: 'translate(0,184px)' }, { transform: 'translate(-44px,-14px)' }], 1030, 460, 'cubic-bezier(.35,.1,.3,1)');
  go(q('.ck'), [{ opacity: 0 }, { opacity: 1 }], 1500, 520, 'ease-in-out'); // silver to charcoal
  // the name appears from the middle outwards
  [].forEach.call(wd.querySelectorAll('path'), function (p, i) { go(p, [{ opacity: 0, transform: 'translateY(9px)' }, { opacity: 1, transform: 'none' }], 1450 + Math.abs(i - 4.5) * 62, 420, 'cubic-bezier(.2,.6,.3,1)'); });
  // the background melts into the shop's own colour
  go(lt, [{ opacity: 0 }, { opacity: 1 }], 1000, 1500, 'cubic-bezier(.4,0,.3,1)');
  if (loop) { // back to dark, then from the start
    setTimeout(function () { [].forEach.call(box.children, function (e) { go(e, [{ opacity: 1 }, { opacity: 0 }], 0, 600, 'ease-in-out'); }); }, 3900);
    setTimeout(function () { box.innerHTML = ''; window.CDIntro(box, leave, true); }, 4600); return;
  }
  setTimeout(function land(n) {
    if (gone) return; gone = true;
    var img = document.querySelector('header.top .logo img'), r = img && img.getBoundingClientRect();
    if (!(r && r.width)) { gone = false; n = (n || 0) + 1; return n > 20 ? leave() : setTimeout(function () { land(n); }, 100); } // shop still loading: the logo simply waits
    var s = mk.getBoundingClientRect(), S = s.width / 1106, u = r.width / 702, k = u * 150 / 262;
    var to = function (x, y, z) { return 'translate(' + (r.left - s.left + x) + 'px,' + (r.top - s.top + y) + 'px) scale(' + z / S + ')'; };
    box.classList.add('land');
    // the name stays where it is and melts away there; only the symbol travels
    go(wd, [{ opacity: 1 }, { opacity: 0 }], 0, 420, 'ease-in-out');
    go(lt, [{ opacity: 1 }, { opacity: 0 }], 780, 620, 'cubic-bezier(.4,0,.3,1)'); // the shop appears once the symbol is nearly home, so it never flies over the photos
    // the header's own name comes in softly as the symbol arrives (its symbol part stays covered until then)
    go(img, [{ opacity: 0, clipPath: 'inset(0 0 0 23%)' }, { opacity: 1, clipPath: 'inset(0 0 0 23%)' }], 960, 380, 'ease-out');
    go(mk, [{ transform: 'none' }, { transform: to(-427 * k, -6 * k, k) }], 330, 900, 'cubic-bezier(.65,0,.15,1)').onfinish = function () {
      // hand over to the header's logo without a jump in colour
      go(img, [{ opacity: 1, clipPath: 'inset(0)' }, { opacity: 1, clipPath: 'inset(0)' }], 0, 260); go(mk, [{ opacity: 1 }, { opacity: 0 }], 0, 240).onfinish = function () { img.getAnimations().forEach(function (x) { x.cancel(); }); leave(true); };
    };
  }, 3200);
};
