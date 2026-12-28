/*****************************************************************
 ** Author: Asvin Goel, goel@telematique.eu
 **
 ** A plugin for animating slide content.
 **
 ** Version: 0.2.0
 **
 ** License: MIT license (see LICENSE.md)
 **
 ******************************************************************/

'use strict';

// svg.js 3.x exports the element classes as separate named exports; they are
// NOT attached to the `SVG` factory function the way svg.js 2.x exposed them.
// The upstream Rajgoel plugin still calls `new SVG.Timeline()`, which throws
// "SVG.Timeline is not a constructor" on svg.js 3 and breaks every animation.
// Import Timeline directly and use it below (see `new Timeline()`).
import { SVG, Timeline } from '@svgdotjs/svg.js';

window.RevealAnimate = window.RevealAnimate || {
  id: 'RevealAnimate',
  init: function (deck) {
    initAnimate.call(this, deck);
  },
  play: function () {
    play();
  },
  pause: function () {
    pause();
  },
  seek: function (timestamp) {
    seek(timestamp);
  }
};

const initAnimate = function (Reveal) {
  if (
    document.querySelector(
      'section[data-markdown]:not([data-markdown-parsed])'
    ) ||
    document.querySelector('[data-load]:not([data-loaded])')
  ) {
    // wait for other plugins to parse markdown and load external content
    setTimeout(initAnimate, 100, Reveal);
    return;
  }

  var config = Reveal.getConfig().animate || {};
  var autoplay = config.autoplay;

  var playback = false;
  var isRecording = false;
  var animatedSVGs = [];

  var printMode = /print-pdf/gi.test(window.location.search);

  function parseJSON(str) {
    str = str.replace(/(\r\n|\n|\r|\t)/gm, ''); // remove line breaks and tabs
    var json;
    try {
      json = JSON.parse(str, function (key, value) {
        if (
          value &&
          typeof value === 'string' &&
          value.indexOf('function') === 0
        ) {
          // we can only pass a function as string in JSON ==> doing a real function
          //			        eval("var jsFunc = " + value);
          var jsFunc = new Function('return ' + value)();
          return jsFunc;
        }
        return value;
      });
    } catch (e) {
      return null;
    }
    return json;
  }

  function parseComments(element) {
    var config = {};
    var comments = element.innerHTML.trim().match(/<!--[\s\S]*?-->/g);
    //console.log(comments)
    if (comments !== null)
      for (var k = 0; k < comments.length; k++) {
        comments[k] = comments[k].replace(/<!--/, '');
        comments[k] = comments[k].replace(/-->/, '');
        var config = parseJSON(comments[k]);
        //console.warn(comments[k], config);

        if (config && typeof config === 'object') {
          if (
            config.animation &&
            Array.isArray(config.animation) &&
            config.animation.length &&
            !Array.isArray(config.animation[0])
          ) {
            // without fragments, the animation can be specified as a single array (animation steps)
            config.animation = [config.animation];
          }
          break;
        }
      }

    //console.warn(element, config);
    return config;
  }

  /*****************************************************************
   ** Set up animations
   ******************************************************************/
  function setupAnimations(index, container, config) {
    // console.warn('setupAnimations', container, config);
    container.setAttribute('data-animation-index', index);
    animatedSVGs.push({
      svg: [...container.querySelectorAll('svg')].map(svg => SVG(svg)),
      // Opt-in looping: set "loop": true in the animation config to make the
      // animation restart from the beginning when it finishes (used by the demo
      // for a more appealing continuous loop). Defaults off, so normal lecture
      // slides keep the manual fragment-by-fragment behaviour.
      loop: !!(config && config.loop)
    });
    // console.log(animatedSVGs);
    if (!config) return;

    //		container.svg = SVG( container.querySelector('svg') );
    // pre-animation setup
    var setup = config.setup;
    // console.log(animatedSVGs[index].svg, setup);
    if (setup) {
      for (var i = 0; i < setup.length; i++) {
        try {
          if (setup[i].element) {
            // console.log(
            //   setup[i].element,
            //   setup[i].modifier,
            //   setup[i].parameters
            // );
            var formattedElement = setup[i].element.replaceAll('\\', '\\\\'); // backslashes for querySelector
            if (formattedElement.includes('mj[')) {
              formattedElement = formattedElement.replaceAll(
                'mj[',
                'g[data-latex='
              );
            }
            var elements = animatedSVGs[index].svg.map(svg =>
              svg.find(formattedElement)
            );
            if (!elements.length) {
              console.warn(
                'Cannot find element to set up with selector: ' +
                  formattedElement +
                  '!'
              );
            }

            for (var j = 0; j < elements.length; j++) {
              if (typeof setup[i].modifier === 'function') {
                // if modifier is function execute it
                setup[i].modifier.apply(elements[j], setup[i].parameters);
              } else {
                // apply modifier to element
                elements[j][setup[i].modifier].apply(
                  elements[j],
                  setup[i].parameters
                );
              }
            }
          } else {
            // no element is provided
            if (typeof setup[i].modifier === 'function') {
              // if modifier is function execute it
              animatedSVGs[index].svg.forEach(svg => {
                setup[i].modifier.apply(svg, setup[i].parameters);
              });
            } else {
              // apply modifier to root
              animatedSVGs[index].svg.forEach(svg => {
                svg[setup[i].modifier].apply(svg, setup[i].parameters);
              });
            }
          }
        } catch (error) {
          // Log with separate arguments: string-concatenating a thrown value
          // can itself throw (e.g. an object with no usable toString), which
          // previously aborted the whole animation setup.
          console.error('sliveshow: error setting up element', setup[i], error);
        }
      }
      //console.warn(animatedSVGs[index].svg.node.getAttribute("style"));
    }

    animatedSVGs[index].animation = new Timeline().persist(true);
    watchTime(animatedSVGs[index]);
    animatedSVGs[index].animationSchedule = []; // completion time of each fragment animation

    // setup animation
    var animations = config.animation;
    // TODO: auto-shift animation for fragments in same slide
    // should be implemented after auto-append fragments
    // or any way to update the fragment index
    // for (var i = 0; i < index; i++) {
    //   animations.unshift([]);
    // }
    if (animations) {
      animatedSVGs[index].animationSchedule.length = animations.length;
      var timestamp = 0;
      for (var fragment = 0; fragment < animations.length; fragment++) {
        animatedSVGs[index].animationSchedule[fragment] = {};
        animatedSVGs[index].animationSchedule[fragment].begin = timestamp;
        for (var i = 0; i < animations[fragment].length; i++) {
          try {
            // add each animation step
            var formattedElement = animations[fragment][i].element.replaceAll(
              '\\',
              '\\\\'
            ); // backslashes for querySelector
            if (formattedElement.includes('mj[')) {
              formattedElement = formattedElement.replaceAll(
                'mj[',
                'g[data-latex='
              );
            }
            var elements = animatedSVGs[index].svg.map(svg =>
              svg.find(formattedElement)
            );
            // console.log(
            //   'element(' +
            //     animations[fragment][i].element +
            //     ').' +
            //     animations[fragment][i].modifier +
            //     '(' +
            //     animations[fragment][i].parameters +
            //     ')'
            // );
            if (!elements.length) {
              console.warn(
                'Cannot find element to animate with selector: ' +
                  formattedElement +
                  '!'
              );
            }
            for (var j = 0; j < elements.length; j++) {
              elements[j].timeline(animatedSVGs[index].animation);
              var anim = elements[j].animate(
                animations[fragment][i].duration,
                animations[fragment][i].delay,
                animations[fragment][i].when
              );
              anim[animations[fragment][i].modifier].apply(
                anim,
                animations[fragment][i].parameters
              );
            }

            //console.log("Duration:", anim.duration());
            timestamp = anim.duration();
          } catch (error) {
            console.error(
              'sliveshow: error setting up animation',
              animations[fragment][i],
              error
            );
          }
        }
        // set animationSchedule for each fragment animation
        var schedule = animatedSVGs[index].animation.schedule();
        if (schedule.length) {
          timestamp = schedule[schedule.length - 1].end;
        }
        animatedSVGs[index].animationSchedule[fragment].end = timestamp;
      }
      animatedSVGs[index].animation.stop();
    }

    // // setup current slide
    // if (Reveal.getCurrentSlide().contains(container)) {
    //   Reveal.layout(); // Update layout to account for svg size
    //   animateSlide(0);
    // }
  }

  function initialize() {
    //console.log("Initialize animations");
    // Get all animations. Scoped to the Reveal container (not `document`):
    // sliveshow also runs standalone animations inside notebook cells
    // (src/notebookAnimate.ts), and other open notebooks keep their cells in
    // the DOM — grabbing those here would let two drivers fight over the
    // same SVGs.
    var elements = Reveal.getRevealElement().querySelectorAll('[data-animate]');
    for (var i = 0; i < elements.length; i++) {
      if (elements[i].hasAttribute('data-src')) {
        console.error(
          "Animations no longer support 'data-src'! Use 'loadcontent' plugin instead."
        );
      }
      var config = parseComments(elements[i]);
      setupAnimations(i, elements[i], config);
    }
    Reveal.layout(); // Update layout to account for svg size
    animateSlide(0);
  }

  // Set up the drawings that joined the deck after it was built: a cell added
  // while presenting, or one whose source was edited. sliveshow fires this
  // event on the deck; the drawings already running are left alone.
  Reveal.getRevealElement().addEventListener('sliveshow:animate', function () {
    var elements = Reveal.getRevealElement().querySelectorAll(
      '[data-animate]:not([data-animation-index])'
    );
    for (var i = 0; i < elements.length; i++) {
      setupAnimations(
        animatedSVGs.length,
        elements[i],
        parseComments(elements[i])
      );
    }
  });

  /*****************************************************************
   ** Stopping a stage at its end
   ******************************************************************/
  // A stage used to be stopped by a setTimeout set for its length. On a busy
  // page that timer fires late, the timeline runs on into the next stage, and
  // the shape of the next click shows faintly before its click. So go by the
  // timeline's own clock: `stopAt` is where it has to stop, checked on every
  // step it takes. A step that lands past the end is wound back in the same
  // task, before the browser paints it.
  function watchTime(entry) {
    entry.stopAt = null;
    entry.animation.on('time', function (event) {
      if (entry.stopAt === null || event.detail < entry.stopAt) {
        return;
      }
      var end = entry.stopAt;
      entry.stopAt = null;
      queueMicrotask(function () {
        // A click may have moved the timeline on in the meantime.
        if (entry.stopAt === null) {
          reachEnd(entry, end);
        }
      });
    });
  }

  function reachEnd(entry, end) {
    try {
      if (entry.looping) {
        entry.animation.time(entry.animationSchedule[0].begin || 0);
        entry.stopAt = end;
        entry.animation.play();
      } else {
        entry.animation.time(end);
        entry.animation.pause();
      }
    } catch (error) {
      console.error('sliveshow: error ending animation stage', error);
    }
  }

  // The animations on the current slide.
  function currentEntries() {
    var slide = Reveal.getCurrentSlide();
    if (!slide) {
      return [];
    }
    return [...slide.querySelectorAll('[data-animate]')]
      .map(
        element => animatedSVGs[element.getAttribute('data-animation-index')]
      )
      .filter(entry => entry && entry.animation && entry.animationSchedule);
  }

  // The stage `entry` is in: stage k belongs to the k-th fragment, and a slide
  // may have more fragments than the animation has stages.
  function stageOf(entry) {
    var fragment = Reveal.getIndices().f + 1 || 0; // in reveal.js fragments start with index 0, here with index 1
    var last = entry.animationSchedule.length - 1;
    return { stage: Math.min(fragment, last), beyond: fragment > last };
  }

  function play() {
    currentEntries().forEach(entry => {
      try {
        var { stage, beyond } = stageOf(entry);
        if (stage < 0) {
          return;
        }
        var end = entry.animationSchedule[stage].end;
        var isLast = stage === entry.animationSchedule.length - 1;
        if (entry.animation.time() >= end && !(entry.loop && isLast)) {
          // nothing (left) to play in this stage
          entry.stopAt = null;
          entry.animation.pause();
          return;
        }
        if (beyond && entry.stopAt !== null) {
          return; // still playing its last stage: let it
        }
        entry.looping = entry.loop && isLast;
        entry.stopAt = end;
        entry.animation.play();
      } catch (error) {
        console.error('sliveshow: error playing animation', error);
      }
    });
  }

  function pause() {
    currentEntries().forEach(entry => {
      try {
        entry.stopAt = null;
        entry.animation.pause();
      } catch (error) {
        console.error('sliveshow: error pausing animation', error);
      }
    });
  }

  function seek(timestamp) {
    currentEntries().forEach(entry => {
      try {
        var { stage, beyond } = stageOf(entry);
        if (stage < 0) {
          return;
        }
        var { begin, end } = entry.animationSchedule[stage];
        if (beyond) {
          // A click that has no stage of its own, such as a bullet next to a
          // looping drawing, must not disturb it. Arriving at the slide with
          // the clicks already made (from the slide after it), show the end.
          if (entry.stopAt !== null || entry.animation.time() >= end) {
            return;
          }
          if (!entry.loop) {
            entry.animation.time(end);
          }
          return;
        }
        entry.stopAt = null;
        entry.animation.time(begin + (timestamp || 0));
      } catch (error) {
        console.error('sliveshow: error seeking animation', error);
      }
    });
  }

  // Control animation
  function animateSlide(timestamp) {
    if (printMode) return;

    //		pause();
    // console.log('Animate slide', timestamp);
    if (timestamp !== undefined) {
      seek(timestamp);
    }
    if (Reveal.isAutoSliding() || autoplay || playback || isRecording) {
      //   console.log('Start animation');
      play();
    } else {
      pause();
    }
    //console.log("Done");
  }

  /*****************************************************************
   ** Print
   ******************************************************************/
  //console.log("createPrintout" + printMode)

  function setupPrintout() {
    var pages = document.querySelectorAll('.pdf-page');
    for (var i = 0; i < pages.length; i++) {
      var fragment = -1;
      var current = pages[i].querySelectorAll('.current-fragment');
      for (var j = 0; j < current.length; j++) {
        if (Number(current[j].getAttribute('data-fragment-index')) > fragment) {
          fragment = Number(current[j].getAttribute('data-fragment-index'));
        }
      }
      fragment += 1;
      var elements = pages[i].querySelectorAll('[data-animate]');
      for (var j = 0; j < elements.length; j++) {
        const index = elements[j].getAttribute('data-animation-index');
        //console.log(pages[i],fragment, elements[j]);

        // set visibility for fragments
        var fragments = elements[j].querySelectorAll(
          'svg [data-fragment-index]'
        );
        //console.log(i,fragment, elements[j], fragments);
        for (var k = 0; k < fragments.length; k++) {
          if (fragments[k].getAttribute('data-fragment-index') < fragment) {
            fragments[k].classList.add('visible');
          }
        }

        // set animation timestamp
        if (
          animatedSVGs[index].animation &&
          animatedSVGs[index].animationSchedule &&
          animatedSVGs[index].animationSchedule[fragment]
        ) {
          //console.log(i,fragment, elements[j].animationSchedule[fragment].begin);
          animatedSVGs[index].animation.time(
            animatedSVGs[index].animationSchedule[fragment].end
          );
        }

        // remove HTML comments to fix problems with printing in Chrome
        elements[j].innerHTML = elements[j].innerHTML.replace(
          /<\!--.*?-->/g,
          ''
        );
      }
    }
  }
  /*****************************************************************
   ** Event listeners
   ******************************************************************/
  Reveal.addEventListener(
    'pdf-ready',
    function (event) {
      //console.log('pdf-ready ',event);
      initialize();
      setupPrintout();
    },
    { once: true }
  );

  if (!printMode) {
    Reveal.addEventListener('ready', function (event) {
      //console.log('ready ');
      initialize();

      Reveal.addEventListener('slidechanged', function () {
        // Stop whatever the slide we left was playing.
        var here = currentEntries();
        animatedSVGs.forEach(entry => {
          if (entry.animation && !here.includes(entry)) {
            entry.stopAt = null;
            entry.animation.pause();
          }
        });
        animateSlide(0);
      });

      Reveal.addEventListener('overviewshown', function (event) {
        // pause animation
        pause();
      });

      /*
			Reveal.addEventListener( 'overviewhidden', function( event ) {
			} );
*/
      Reveal.addEventListener('paused', function (event) {
        //console.log('paused ');
        // pause animation
        pause();
      });
      /*
			Reveal.addEventListener( 'resumed', function( event ) {
console.log('resumed ');
				// resume animation
		} );
*/
      Reveal.addEventListener('fragmentshown', function (event) {
        //console.log("fragmentshown",event);
        animateSlide(0);
      });

      Reveal.addEventListener('fragmenthidden', function (event) {
        //console.log("fragmentshown",event);
        animateSlide(0);
      });
    });
  }

  /*****************************************************************
   ** Playback
   ******************************************************************/

  document.addEventListener('seekplayback', function (event) {
    //console.log('event seekplayback ' + event.timestamp);
    // set animation to event.timestamp
    animateSlide(event.timestamp);
  });

  document.addEventListener('startplayback', function (event) {
    //console.log('event startplayback ' + event.timestamp);
    playback = true;
    animateSlide(event.timestamp);
  });

  document.addEventListener('stopplayback', function (event) {
    //console.log('event stopplayback ', event);
    playback = false;
    animateSlide();
  });

  document.addEventListener('startrecording', function (event) {
    //console.log('event startrecording ' + event.timestamp);
    isRecording = true;
    animateSlide(0);
  });

  document.addEventListener('stoprecording', function (event) {
    //console.log('event stoprecording ' + event.timestamp);
    isRecording = false;
    animateSlide();
  });

  // Reset the animations when the slideshow enters or leaves full screen.
  document.addEventListener('fullscreenchange', function (event) {
    var root = Reveal.getRevealElement();
    // This listener outlives its deck: sliveshow builds a new one for every
    // show and every rebuild. A deck that has been taken down has nothing to
    // reset, and its Reveal can no longer say which slide is current.
    if (!root || !root.isConnected) {
      return;
    }
    for (var i = 0; i < animatedSVGs.length; i++) {
      try {
        if (animatedSVGs[i].animation && animatedSVGs[i].animationSchedule) {
          animatedSVGs[i].stopAt = null;
          animatedSVGs[i].animation.stop();
        }
      } catch (error) {
        console.error('sliveshow: error stopping animation', i, error);
      }
    }
    // Entering full screen: the loop above also stopped the slide on screen,
    // whose animation started when the deck was built - a moment before
    // sliveshow asked for full screen. Start it again from the beginning, or
    // the first slide stays frozen in its `setup` state until you leave it
    // and come back.
    var screen = document.fullscreenElement;
    if (screen && screen.contains(root)) {
      try {
        animateSlide(0);
      } catch (error) {
        console.error('sliveshow: error restarting animation', error);
      }
    }
  });

  this.play = play;
  this.pause = pause;
  this.seek = seek;
  return this;
};

export {};
