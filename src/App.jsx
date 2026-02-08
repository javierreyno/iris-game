import { useState, useEffect, useRef, useCallback } from 'react';

// ========== CUSTOMIZATION SECTION ==========
const QUESTIONS = [
  { question: "Which of these did we go to on our first night in SF?", correct: "The Exploratorium", wrong: ["Palace of Fine Arts", "Daeho", "Bernal Heights"] },
  { question: "Which was NOT a form of transporation we took to Muir Woods?", correct: "Lyft", wrong: ["Ferry", "Bus", "Shuttle"] },
  { question: "What was the first game we played at the Game Parlor?", correct: "Exploding Kittens", wrong: ["Rotton Tomatoes", "Monopoly", "Uno"] },
  { question: "What was the name of the town we visited while in Santa Barbara?", correct: "Solvang", wrong: ["Goleta", "Ostrich Land", "Santa Ana"] },
  { question: "How many individual instances did I see you over the summer before I started school?", correct: "6", wrong: ["3", "4", "5", "7", "8"]}
];

const SETTINGS = {
  maxHealth: 3,
  fallSpeed: 0.5,
  spawnInterval: 1800,
  snowSpawnInterval: 1000,
};

export default function ValentineGame() {
  const [gameState, setGameState] = useState('intro1'); // intro1, intro2, start, calibration, playing, paused, gameover, win
  const [controlMode, setControlMode] = useState('camera'); // 'camera' or 'keyboard'
  const [cameraAllowed, setCameraAllowed] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [loadingStatus, setLoadingStatus] = useState('');
  const [handDetected, setHandDetected] = useState(false);
  const [grabCount, setGrabCount] = useState(0);
  const [health, setHealth] = useState(SETTINGS.maxHealth);
  const [score, setScore] = useState(0);
  const [currentQ, setCurrentQ] = useState(0);
  const [message, setMessage] = useState('');
  const [showMessage, setShowMessage] = useState(false);
  const [debugInfo, setDebugInfo] = useState({ avgDist: 0, x: 50 });
  const [diagnostics, setDiagnostics] = useState([]);
  
  const [questionStep, setQuestionStep] = useState(1);

  // Performance refs - bypass React for real-time updates
  const videoRef = useRef(null);
  const pipVideoRef = useRef(null);
  const streamRef = useRef(null);
  const handsRef = useRef(null);
  const catcherRef = useRef(null);
  const grabIndicatorRef = useRef(null);
  const itemsContainerRef = useRef(null);
  const calibrationDotRef = useRef(null);
  const calibrationSliderRef = useRef(null);
  
  // Game state refs
  const handXRef = useRef(0.5);
  const handYRef = useRef(0.5);
  const targetHandXRef = useRef(0.5); // Raw value from MediaPipe
  const targetHandYRef = useRef(0.5);
  const isGrabbingRef = useRef(false);
  const handDetectedRef = useRef(false);
  const wasGrabbingRef = useRef(false);
  const frameCountRef = useRef(0);
  const smoothingRef = useRef(0.3); // Lower = smoother but more lag, Higher = responsive but jerky
  const keyboardSpeedRef = useRef(0.01); // Speed for keyboard movement
  const keysPressed = useRef({ left: false, right: false, grab: false });

  // Keyboard controls
  useEffect(() => {
    const handleKeyDown = (e) => {
      // Escape to pause (works in both modes)
      if (e.key === 'Escape') {
        if (gameState === 'playing') {
          pauseGame();
        } else if (gameState === 'paused') {
          resumeGame();
        }
        return;
      }

        // Enter to advance intro screens
        if (e.key === 'Enter') {
          if (gameState === 'intro1') {
            e.preventDefault();
            setGameState('intro2');
            return;
        }
        if (gameState === 'intro2') {
          e.preventDefault();
          setGameState('start');
          return;
        }
        if (gameState === 'win' && questionStep === 1) {
          e.preventDefault();
          setQuestionStep(2);
        return;
        }
      }
      
      if (controlMode !== 'keyboard') return;
      
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
        keysPressed.current.left = true;
      }
      if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
        keysPressed.current.right = true;
      }
      if (e.key === ' ' || e.key === 'Spacebar') {
        e.preventDefault();
        keysPressed.current.grab = true;
        isGrabbingRef.current = true;
        if (!wasGrabbingRef.current) {
          setGrabCount(c => c + 1);
        }
        wasGrabbingRef.current = true;
      }
    };
    
    const handleKeyUp = (e) => {
      if (controlMode !== 'keyboard') return;
      
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
        keysPressed.current.left = false;
      }
      if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
        keysPressed.current.right = false;
      }
      if (e.key === ' ' || e.key === 'Spacebar') {
        keysPressed.current.grab = false;
        isGrabbingRef.current = false;
        wasGrabbingRef.current = false;
      }
    };
    
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, [controlMode, gameState]);

  // Keyboard movement loop
  useEffect(() => {
    if (controlMode !== 'keyboard') return;
    if (gameState !== 'playing' && gameState !== 'calibration') return;
    
    let animId;
    const keyboardLoop = () => {
      if (keysPressed.current.left) {
        targetHandXRef.current = Math.max(0.05, targetHandXRef.current - keyboardSpeedRef.current);
      }
      if (keysPressed.current.right) {
        targetHandXRef.current = Math.min(0.95, targetHandXRef.current + keyboardSpeedRef.current);
      }
      handDetectedRef.current = true;
      setHandDetected(true);
      setDebugInfo({ avgDist: isGrabbingRef.current ? '0.000' : '0.300', x: (targetHandXRef.current * 100).toFixed(0) });
      
      animId = requestAnimationFrame(keyboardLoop);
    };
    
    animId = requestAnimationFrame(keyboardLoop);
    return () => cancelAnimationFrame(animId);
  }, [controlMode, gameState]);
  
  // Falling items stored in ref, not state
  const fallingItemsRef = useRef([]);
  const lastSpawnRef = useRef(0);
  const lastSnowRef = useRef(0);
  const itemIdRef = useRef(0);
  const gameLoopRef = useRef(null);
  const currentQRef = useRef(0);
  const healthRef = useRef(SETTINGS.maxHealth);

  const addDiagnostic = (msg, isError = false) => {
    const time = new Date().toLocaleTimeString();
    setDiagnostics(prev => [...prev.slice(-10), { time, msg, isError }]);
  };

  const isSecureContext = () => {
    return window.isSecureContext || 
           window.location.hostname === 'localhost' || 
           window.location.hostname === '127.0.0.1';
  };

  // Create a falling item DOM element
  /* ============================================================
      IMAGE #4: SNOWFLAKE
      File: public/snowflake.png
      Native size: 16 x 16 pixels
      Display size: 32 x 32 pixels (2x scale)
      
      TO USE: In the snow section below, replace:
        el.innerHTML = '<span style="font-size: 1.875rem;">❄️</span>';
      With:
        el.innerHTML = '<img src="/snowflake.png" style="width: 32px; height: 32px; image-rendering: pixelated;" />';
  ============================================================ */
  const createItemElement = (item) => {
    const el = document.createElement('div');
    el.id = `item-${item.id}`;
    el.style.cssText = `
      position: absolute;
      left: ${item.x * 100}%;
      top: ${item.y * 100}%;
      transform: translateX(-50%);
      will-change: transform, top;
      pointer-events: none;
    `;
    
    if (item.type === 'snow') {
  el.innerHTML = '<img src="/snowflake.png" alt="Snow" style="width: 52px; height: 52px; image-rendering: pixelated;" />';

    } else {
      el.innerHTML = `<div style="
        padding: 0.5rem 1rem;
        border-radius: 9999px;
        font-weight: bold;
        box-shadow: 0 4px 6px rgba(0,0,0,0.1);
        background: ${item.type === 'correct' ? '#aa93b8' : '#aa93b8'};
        color: white;
        white-space: nowrap;
      ">${item.text}</div>`;
    }
    return el;
  };

  const initHandTracking = useCallback(async () => {
    setCameraError('');
    setDiagnostics([]);
    
    if (!isSecureContext()) {
      setCameraError('Camera requires HTTPS.');
      addDiagnostic('ERROR: Not a secure context', true);
      return;
    }
    addDiagnostic('✓ Secure context OK');

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraError('Camera API not available.');
      addDiagnostic('ERROR: mediaDevices API not found', true);
      return;
    }
    addDiagnostic('✓ Camera API available');

    try {
      setLoadingStatus('Requesting camera access...');
      addDiagnostic('Requesting camera permission...');
      
      // Lower resolution for better performance
      const stream = await navigator.mediaDevices.getUserMedia({ 
        video: { 
          width: { ideal: 320 },
          height: { ideal: 240 },
          facingMode: 'user',
          frameRate: { ideal: 30 }
        },
        audio: false
      });
      
      streamRef.current = stream;
      addDiagnostic('✓ Camera stream obtained');
      
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.onloadedmetadata = () => {
          videoRef.current.play().then(() => {
            addDiagnostic('✓ Video element playing');
          }).catch(e => {
            addDiagnostic(`Video play error: ${e.message}`, true);
          });
        };
      }
      
      setCameraAllowed(true);
      setLoadingStatus('Loading hand tracking AI...');
      addDiagnostic('Loading MediaPipe Hands...');

      const loadScript = (src) => {
        return new Promise((resolve, reject) => {
          if (document.querySelector(`script[src="${src}"]`)) {
            resolve();
            return;
          }
          const script = document.createElement('script');
          script.src = src;
          script.crossOrigin = 'anonymous';
          script.onload = resolve;
          script.onerror = reject;
          document.head.appendChild(script);
        });
      };

      try {
        await loadScript('https://cdn.jsdelivr.net/npm/@mediapipe/hands@0.4.1646424915/hands.js');
        addDiagnostic('✓ Hands script loaded');
        
        await loadScript('https://cdn.jsdelivr.net/npm/@mediapipe/camera_utils@0.3.1640029074/camera_utils.js');
        addDiagnostic('✓ Camera utils script loaded');
        
        await new Promise(r => setTimeout(r, 100));
      } catch (e) {
        addDiagnostic(`MediaPipe load error: ${e.message}`, true);
        setCameraError(`Failed to load hand tracking: ${e.message}`);
        return;
      }

      const Hands = window.Hands;
      const Camera = window.Camera;
      
      if (!Hands || !Camera) {
        addDiagnostic('ERROR: MediaPipe not found on window', true);
        setCameraError('Hand tracking library failed to initialize');
        return;
      }
      addDiagnostic('✓ MediaPipe classes found');

      setLoadingStatus('Initializing hand detection...');
      
      const hands = new Hands({
        locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands@0.4.1646424915/${file}`
      });

      hands.setOptions({
        maxNumHands: 1,
        modelComplexity: 0,
        minDetectionConfidence: 0.6,
        minTrackingConfidence: 0.5
      });

      hands.onResults((results) => {
        if (results.multiHandLandmarks && results.multiHandLandmarks[0]) {
          const landmarks = results.multiHandLandmarks[0];
          handDetectedRef.current = true;
          
          // Set TARGET position (will be smoothed in animation loop)
          targetHandXRef.current = 1 - landmarks[0].x;
          targetHandYRef.current = landmarks[0].y;
          
          const palm = landmarks[0];
          const fingertips = [landmarks[8], landmarks[12], landmarks[16], landmarks[20]];
          const avgDist = fingertips.reduce((sum, tip) => {
            return sum + Math.sqrt(Math.pow(tip.x - palm.x, 2) + Math.pow(tip.y - palm.y, 2));
          }, 0) / 4;
          
          const grabbing = avgDist < 0.15;
          isGrabbingRef.current = grabbing;
          
          if (grabbing && !wasGrabbingRef.current) {
            setGrabCount(c => c + 1);
          }
          wasGrabbingRef.current = grabbing;
          
          // Throttled React state updates
          if (frameCountRef.current % 15 === 0) {
            setHandDetected(true);
            setDebugInfo({ avgDist: avgDist.toFixed(3), x: (targetHandXRef.current * 100).toFixed(0) });
          }
        } else {
          handDetectedRef.current = false;
          if (frameCountRef.current % 15 === 0) setHandDetected(false);
        }
      });

      handsRef.current = hands;
      await hands.initialize();
      addDiagnostic('✓ Hands model initialized');

      // Skip more frames - process every 3rd frame
      const camera = new Camera(videoRef.current, {
        onFrame: async () => {
          frameCountRef.current++;
          if (frameCountRef.current % 3 !== 0) return;
          if (handsRef.current && videoRef.current && videoRef.current.readyState >= 2) {
            await handsRef.current.send({ image: videoRef.current });
          }
        },
        width: 320,
        height: 240
      });
      
      await camera.start();
      addDiagnostic('✓ Camera processing started');
      setLoadingStatus('');
      setGameState('calibration');
      
    } catch (err) {
      console.error('Camera error:', err);
      let errorMsg = 'Camera access failed. ';
      
      if (err.name === 'NotAllowedError') {
        errorMsg += 'Permission denied. Click camera icon in address bar, allow access, and refresh.';
      } else if (err.name === 'NotFoundError') {
        errorMsg += 'No camera found.';
      } else if (err.name === 'NotReadableError') {
        errorMsg += 'Camera in use by another app.';
      } else {
        errorMsg += `Error: ${err.message || err.name}`;
      }
      
      setCameraError(errorMsg);
      addDiagnostic(`ERROR: ${err.name}: ${err.message}`, true);
      setLoadingStatus('');
    }
  }, []);

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach(track => track.stop());
      }
      if (gameLoopRef.current) {
        cancelAnimationFrame(gameLoopRef.current);
      }
    };
  }, []);

  // Separate smooth animation loop for hand movement (decoupled from MediaPipe)
  useEffect(() => {
    if (gameState !== 'playing' && gameState !== 'calibration' && gameState !== 'paused') return;
    
    let animId;
    const smoothLoop = () => {
      // Lerp towards target position
      const smooth = smoothingRef.current;
      handXRef.current += (targetHandXRef.current - handXRef.current) * smooth;
      handYRef.current += (targetHandYRef.current - handYRef.current) * smooth;
      
      const grabbing = isGrabbingRef.current;
      
      // Update DOM elements
      if (catcherRef.current && gameState === 'playing') {
  catcherRef.current.style.left = `${handXRef.current * 100}%`;
  catcherRef.current.innerHTML = grabbing 
    ? '<img src="/closed-hand.png" alt="Hand" style="width: 135px; height: auto; image-rendering: pixelated;" />'
    : '<img src="/open-hand.png" alt="Hand" style="width: 175px; height: auto; image-rendering: pixelated;" />';
  catcherRef.current.style.transform = `translateX(-50%)`;
}

      if (grabIndicatorRef.current) {
        grabIndicatorRef.current.textContent = grabbing ? '✊ GRAB' : '🖐 Open';
        grabIndicatorRef.current.style.background = grabbing ? '#22c55e' : 'rgba(255,255,255,0.7)';
        grabIndicatorRef.current.style.color = grabbing ? 'white' : '#4b5563';
      }
      if (calibrationDotRef.current) {
        calibrationDotRef.current.style.left = `${handXRef.current * 100}%`;
        calibrationDotRef.current.style.top = `${handYRef.current * 100}%`;
        calibrationDotRef.current.style.display = handDetectedRef.current ? 'block' : 'none';
      }
      if (calibrationSliderRef.current) {
        calibrationSliderRef.current.style.left = `calc(${handXRef.current * 100}% - 16px)`;
        calibrationSliderRef.current.textContent = grabbing ? '✊' : '🖐';
      }
      
      animId = requestAnimationFrame(smoothLoop);
    };
    
    animId = requestAnimationFrame(smoothLoop);
    return () => cancelAnimationFrame(animId);
  }, [gameState]);

  useEffect(() => {
    if (pipVideoRef.current && streamRef.current) {
      pipVideoRef.current.srcObject = streamRef.current;
    }
  }, [cameraAllowed, gameState]);

  // Sync refs with state
  useEffect(() => {
    currentQRef.current = currentQ;
  }, [currentQ]);
  
  useEffect(() => {
    healthRef.current = health;
  }, [health]);

  // Main game loop - all DOM manipulation, no React state during gameplay
  useEffect(() => {
    if (gameState !== 'playing') return;
    
    const container = itemsContainerRef.current;
    if (!container) return;
    
    // Clear any existing items
    container.innerHTML = '';
    fallingItemsRef.current = [];
    
    let lastTime = performance.now();
    
    const gameLoop = (timestamp) => {
      const delta = timestamp - lastTime;
      lastTime = timestamp;
      const q = QUESTIONS[currentQRef.current];
      
      if (!q) {
        setQuestionStep(1);
        setGameState('win');
        return;
      }
      
      // Spawn answers
      if (timestamp - lastSpawnRef.current > SETTINGS.spawnInterval) {
        lastSpawnRef.current = timestamp;
        const allAnswers = [q.correct, ...q.wrong];
        const answer = allAnswers[Math.floor(Math.random() * allAnswers.length)];
        const item = {
          id: itemIdRef.current++,
          type: answer === q.correct ? 'correct' : 'wrong',
          text: answer,
          x: Math.random() * 0.7 + 0.15,
          y: -0.05,
        };
        fallingItemsRef.current.push(item);
        container.appendChild(createItemElement(item));
      }
      
      // Spawn snow
      if (timestamp - lastSnowRef.current > SETTINGS.snowSpawnInterval) {
        lastSnowRef.current = timestamp;
        const item = {
          id: itemIdRef.current++,
          type: 'snow',
          x: Math.random(),
          y: -0.05,
        };
        fallingItemsRef.current.push(item);
        container.appendChild(createItemElement(item));
      }
      
      // Update positions and check collisions
      const catcherLeft = handXRef.current - 0.05;
      const catcherRight = handXRef.current + 0.05;
      const catchZone = 0.82;
      const toRemove = [];
      
      for (const item of fallingItemsRef.current) {
        item.y += SETTINGS.fallSpeed * delta / 1000;
        
        const el = document.getElementById(`item-${item.id}`);
        if (el) {
          el.style.top = `${item.y * 100}%`;
        }
        
        // Collision detection
        if (item.y > catchZone && item.y < catchZone + 0.12) {
          if (item.x > catcherLeft && item.x < catcherRight) {
            if (item.type === 'snow') {
              toRemove.push(item.id);
              healthRef.current = Math.max(0, healthRef.current - 1);
              setHealth(healthRef.current);
              setMessage('TOO COLD');
              setShowMessage(true);
              setTimeout(() => setShowMessage(false), 500);
              if (healthRef.current <= 0) {
                setGameState('gameover');
                return;
              }
            } else if (isGrabbingRef.current) {
              toRemove.push(item.id);
              if (item.type === 'correct') {
                setScore(s => s + 1);
                setMessage('YUHHH');
                setShowMessage(true);
                setTimeout(() => setShowMessage(false), 800);
                setCurrentQ(q => q + 1);
                // Clear all items on correct answer
                fallingItemsRef.current.forEach(i => {
                  const el = document.getElementById(`item-${i.id}`);
                  if (el) el.remove();
                });
                fallingItemsRef.current = [];
              } else {
                healthRef.current = Math.max(0, healthRef.current - 1);
                setHealth(healthRef.current);
                setMessage('Wrong answer!');
                setShowMessage(true);
                setTimeout(() => setShowMessage(false), 500);
                if (healthRef.current <= 0) {
                  setGameState('gameover');
                  return;
                }
              }
            }
          }
        }
        
        // Remove if off screen
        if (item.y > 1.1) {
          toRemove.push(item.id);
        }
      }
      
      // Clean up removed items
      for (const id of toRemove) {
        const el = document.getElementById(`item-${id}`);
        if (el) el.remove();
        fallingItemsRef.current = fallingItemsRef.current.filter(i => i.id !== id);
      }
      
      gameLoopRef.current = requestAnimationFrame(gameLoop);
    };
    
    gameLoopRef.current = requestAnimationFrame(gameLoop);
    
    return () => {
      if (gameLoopRef.current) {
        cancelAnimationFrame(gameLoopRef.current);
      }
    };
  }, [gameState]);

  const startGame = () => {
    setHealth(SETTINGS.maxHealth);
    healthRef.current = SETTINGS.maxHealth;
    setScore(0);
    setCurrentQ(0);
    currentQRef.current = 0;
    lastSpawnRef.current = 0;
    lastSnowRef.current = 0;
    fallingItemsRef.current = [];
    targetHandXRef.current = 0.5;
    handXRef.current = 0.5;
    setGameState('playing');
  };

  const pauseGame = () => {
    setGameState('paused');
  };

  const resumeGame = () => {
    lastSpawnRef.current = performance.now();
    lastSnowRef.current = performance.now();
    setGameState('playing');
  };

  const quitGame = () => {
    // Clear falling items
    if (itemsContainerRef.current) {
      itemsContainerRef.current.innerHTML = '';
    }
    fallingItemsRef.current = [];
    targetHandXRef.current = 0.5;
    handXRef.current = 0.5;
    setHandDetected(false);
    setGrabCount(0);
    setGameState('start');
  };

  const goToCalibration = () => {
    // Clear falling items
    if (itemsContainerRef.current) {
      itemsContainerRef.current.innerHTML = '';
    }
    fallingItemsRef.current = [];
    targetHandXRef.current = 0.5;
    handXRef.current = 0.5;
    setHandDetected(false);
    setGameState('calibration');
    setGrabCount(0);
  };

  return (
    /* ============================================================
        IMAGE #8 (OPTIONAL): GAME BACKGROUND
        File: public/game-bg.png
        
        TO USE: Change the className below or add backgroundImage:
        style={{ 
          backgroundImage: 'url(/game-bg.png)',
          backgroundSize: 'cover',
          imageRendering: 'pixelated',
        }}
    ============================================================ */

  <div
    className="relative w-full h-screen overflow-hidden"
    style={{
    backgroundImage: gameState === "playing" ? "url('/rainbow_lake.png')" : undefined,
    backgroundSize: "cover",
    backgroundPosition: "center",
    backgroundRepeat: "no-repeat",
    }}
  >
  <video ref={videoRef} className="hidden" playsInline muted autoPlay />


      
      {/* ============================================================
          INTRO SCREEN 1 - Shows 3 images
          Files needed:
            - public/intro1-img1.png (left image)
            - public/intro1-img2.png (center image)  
            - public/intro1-img3.png (right image)
          Recommended native size: 128 x 128 pixels each
          Display size: 256 x 256 pixels (2x scale)
      ============================================================ */}
      {gameState === 'intro1' && (
        <div 
          className="absolute inset-0 flex flex-col items-center justify-center z-20 p-4"
          style={{ background: '#aa93b8' }} // ADJUST: Background color
        >
          {/* Container for the 3 images */}
          <div 
        className="flex flex-col items-center"
        style={{ transform: "translateY(0px)"}}
        >
        
        <img
          src="/Book!.png"
          alt="Book"
          style={{width: 750, height: "auto", marginTop: 16, imageRendering: "pixelated"}}
        />

        <img 
          src="Text_box-1.png"
          alt="Text Box 1"
          style={{width: 1000, height: "auto", marginTop: -200, imageRendering: "pixelated", marginBottom: '-200px'}}
        />

        <p 
  className="text-xl animate-pulse"
  style={{ color: '#f5e6d3', fontFamily: 'monospace', marginTop: '-40px' }}
>
  Press Enter to continue...
</p>

        </div>
      </div>
    )}

      {/* ============================================================
          INTRO SCREEN 2 - Same layout, but one image is replaced
          Files needed:
            - public/intro1-img1.png (left - same as screen 1)
            - public/intro2-img2.png (center - REPLACED image)  
            - public/intro1-img3.png (right - same as screen 1)
          
          Or use different images for all 3 if you want!
      ============================================================ */}
      {gameState === 'intro2' && (
        <div 
          className="absolute inset-0 flex flex-col items-center justify-center z-20 p-4"
          style={{ background: '#aa93b8' }} // ADJUST: Background color
        >
          {/* Container for the 3 images */}
          <div 
        className="flex flex-col items-center"
        style={{ transform: "translateY(0px)"}}
        >
        
        <img
          src="/Book!.png"
          alt="Book"
          style={{width: 750, height: "auto", marginTop: 16, imageRendering: "pixelated"}}
        />

        <img 
          src="Text_box-2.png"
          alt="Text Box 1"
          style={{width: 1000, height: "auto", marginTop: -200, imageRendering: "pixelated", marginBottom: '-200px'}}
        />

        <p 
  className="text-xl animate-pulse"
  style={{ color: '#f5e6d3', fontFamily: 'monospace', marginTop: '-40px' }}
>
  Press Enter to continue...
</p>

        </div>
      </div>
    )}


      {/* PIP Camera - only for camera mode */}
      {controlMode === 'camera' && cameraAllowed && (gameState === 'calibration' || gameState === 'playing' || gameState === 'paused') && (
        <div className={`absolute z-30 rounded-xl overflow-hidden border-4 shadow-xl bg-black ${
          gameState === 'calibration' 
            ? 'top-4 left-1/2 transform -translate-x-1/2 w-72 h-52 border-purple-400' 
            : 'top-3 right-3 w-36 h-28 border-purple-300'
        }`}>
          <video 
            ref={pipVideoRef}
            className="w-full h-full object-cover transform scale-x-[-1]" 
            playsInline muted autoPlay
          />
          <div 
            ref={calibrationDotRef}
            className="absolute w-5 h-5 rounded-full border-2 border-green-400 bg-green-400/30 transform -translate-x-1/2 -translate-y-1/2 pointer-events-none"
            style={{ left: '50%', top: '50%', willChange: 'left, top', display: handDetected ? 'block' : 'none' }}
          />
          {(gameState === 'playing' || gameState === 'calibration') && (
            <div 
              ref={grabIndicatorRef}
              className="absolute bottom-1 left-1 px-2 py-1 rounded text-xs font-bold"
              style={{ background: 'rgba(255,255,255,0.7)', color: '#4b5563' }}
            >
              🖐 Open
            </div>
          )}
        </div>
      )}

      {/* START SCREEN */}
      {gameState === 'start' && (
        /* ============================================================
            IMAGE #7 (OPTIONAL): MAIN MENU BACKGROUND
            File: public/menu-bg.png
            
            TO USE: Change the className or add backgroundImage style
        ============================================================ */
        <div 
        className="absolute inset-0 flex flex-col items-center justify-center z-20 p-4"
        style = {{
        backgroundImage: "url('/rainbow_lake.png')",
        backgroundSize: "cover",      // fill the screen
        backgroundPosition: "center", // keep centered
        backgroundRepeat: "no-repeat",
        }}
        >
     
        <div className="flex flex-col items-center p-8 rounded-2xl max-w-lg"
            style={{ background: 'rgba(255, 255, 255, 0.85)',
            marginBottom: '24px'}}
          >

    <h1 className="text-4xl font-bold mb-4" style={{ color: '#341162' }}>
      But first...
    </h1>
    <p className="text-2xl text-center font-semibold mb-2" style={{ color: '#341162' }}>
      You need to complete this assessment :)<br/>
      EXCEPT we are back at Rainbow Lake AND it started to snow LOL. SOO you must dodge the snow to prevent yourself from getting too cold ^_^
    </p>
        <p className="text-2xl text-center font-semibold mb-2" style={{ color: '#341162' }}>
      (You gotta <strong>grab</strong> the right answer)
    </p>

  </div>

          {/* Control Mode Toggle */}
          <div className="bg-white/80 rounded-xl p-4 mb-4 w-full max-w-sm">
            <p className="font-bold mb-3 text-center"
          style={{color: '#341162'}}>Choose Mode!</p>
            <div className="flex gap-2">
              <button
                onClick={() => setControlMode('camera')}
                className={`flex-1 py-3 px-4 rounded-lg font-bold transition ${
                  controlMode === 'camera' 
                    ? 'bg-purple-500 text-white' 
                    : 'bg-gray-200 text-gray-600 hover:bg-gray-300'
                }`}
              >
                📷 Camera
              </button>
              <button
                onClick={() => setControlMode('keyboard')}
                className={`flex-1 py-3 px-4 rounded-lg font-bold transition ${
                  controlMode === 'keyboard' 
                    ? 'bg-purple-500 text-white' 
                    : 'bg-gray-200 text-gray-600 hover:bg-gray-300'
                }`}
              >
                ⌨️ Keyboard
              </button>
            </div>
            <p className="text-gray-500 text-xs mt-2 text-center">
              {controlMode === 'camera' 
                ? 'use hand gestures to play' 
                : 'use arrow keys / A-D to move, space to grab'}
            </p>
          </div>
          
          {controlMode === 'camera' && !isSecureContext() && (
            <div className="bg-yellow-100 border border-yellow-400 text-yellow-800 px-4 py-2 rounded mb-4 max-w-md text-center text-sm">
              ⚠️ Camera requires HTTPS.
            </div>
          )}
          
          {cameraError && controlMode === 'camera' && (
            <div className="bg-red-100 border border-red-400 text-red-700 px-4 py-3 rounded mb-4 max-w-md text-sm">
              <strong>Error:</strong> {cameraError}
            </div>
          )}
          
          {loadingStatus && (
            <div className="bg-blue-100 border border-blue-400 text-blue-700 px-4 py-2 rounded mb-4 flex items-center gap-2">
              <div className="animate-spin w-4 h-4 border-2 border-blue-500 border-t-transparent rounded-full"></div>
              {loadingStatus}
            </div>
          )}
          
          {controlMode === 'camera' ? (
            <button 
              onClick={initHandTracking}
              disabled={!!loadingStatus}
              className={`px-8 py-4 rounded-full text-xl font-bold shadow-lg mb-4 ${
                loadingStatus ? 'bg-gray-400 text-gray-200' : 'bg-purple-500 text-white hover:bg-purple-600'
              }`}
            >
              Setup Camera
            </button>
          ) : (
            <button 
              onClick={() => setGameState('calibration')}
              className="px-8 py-4 rounded-full text-xl font-bold shadow-lg mb-4 bg-purple-500 text-white hover:bg-purple-600"
            >
            Start with Keyboard
            </button>
          )}
          
          {diagnostics.length > 0 && controlMode === 'camera' && (
            <div className="bg-gray-900 text-green-400 p-3 rounded-lg max-w-lg w-full text-xs font-mono max-h-40 overflow-y-auto">
              {diagnostics.map((d, i) => (
                <div key={i} className={d.isError ? 'text-red-400' : ''}>
                  [{d.time}] {d.msg}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* CALIBRATION */}
      {gameState === 'calibration' && (
        <div className="absolute inset-0 flex flex-col items-center z-20 p-4 pt-2 overflow-auto"
            style={{background: '#aa93b8'}}>
          <h1 className="text-2xl font-bold text-white mb-1">
            {controlMode === 'camera' ? 'Camera Calibration' : 'Keyboard Test'}
          </h1>
          
          {/* Camera preview - only for camera mode */}
          {controlMode === 'camera' && (
            <div className="w-72 h-52 mb-3 flex-shrink-0" />
          )}
          
          {/* Keyboard instructions */}
          {controlMode === 'keyboard' && (
            <div className="bg-white/90 rounded-xl shadow-lg p-4 w-full max-w-sm mb-3">
              <p className="font-bold text-purple-600 mb-2 text-center">Controls:</p>
              <div className="flex justify-center gap-6 text-center">
                <div>
                  <div className="text-2xl mb-1">⬅️ ➡️</div>
                  <p className="text-gray-500 text-xs">Arrow Keys</p>
                </div>
                <div className="text-gray-300">or</div>
                <div>
                  <div className="text-2xl mb-1 font-mono">A D</div>
                  <p className="text-gray-500 text-xs">A / D Keys</p>
                </div>
                <div className="text-gray-300">+</div>
                <div>
                  <div className="text-2xl mb-1">␣</div>
                  <p className="text-gray-500 text-xs">Space = Grab</p>
                </div>
              </div>
            </div>
          )}
          
          {/* Debug info */}
          <div className="bg-white/90 rounded-xl shadow-lg p-3 w-full max-w-sm mb-3">
            <div className="grid grid-cols-3 gap-2 text-sm">
              <div className="bg-gray-100 rounded-lg p-2 text-center">
                <div className="text-gray-500 text-xs">{controlMode === 'camera' ? 'Hand' : 'Ready'}</div>
                <div className={`font-bold ${handDetected ? 'text-green-500' : 'text-red-500'}`}>
                  {handDetected ? '✓ OK' : controlMode === 'camera' ? '✗ None' : 'Press key'}
                </div>
              </div>
              <div className="bg-gray-100 rounded-lg p-2 text-center">
                <div className="text-gray-500 text-xs">Position</div>
                <div className="font-bold text-blue-500">{debugInfo.x}%</div>
              </div>
              <div className="bg-gray-100 rounded-lg p-2 text-center">
                <div className="text-gray-500 text-xs">Grabs</div>
                <div className="font-bold text-purple-600">{grabCount}</div>
              </div>
            </div>
          </div>
          
          {/* Hand position slider */}
          <div className="w-full max-w-sm mb-3">
            <p className="text-white text-xs mb-1 text-center">
              {controlMode === 'camera' ? 'Move your hand left and right:' : 'Use arrow keys or A/D to move:'}
            </p>
            <div className="h-10 bg-white/80 rounded-full relative shadow-inner overflow-hidden">
              <div 
                ref={calibrationSliderRef}
                className="absolute top-1 bottom-1 w-8 bg-purple-400 rounded-full shadow flex items-center justify-center text-lg"
                style={{ left: 'calc(50% - 16px)', willChange: 'left' }}
              >
                🖐
              </div>
            </div>
          </div>
          
          {/* Checklist */}
          <div className="bg-white/80 rounded-xl p-3 w-full max-w-sm mb-3">
            <p className="font-bold text-purple-600 mb-2 text-sm">Before playing, check:</p>
            <div className="space-y-1 text-sm">
              <div className={handDetected ? 'text-green-600' : 'text-gray-400'}>
                {handDetected ? '✓' : '○'} {controlMode === 'camera' ? 'Hand is visible in camera' : 'Movement detected (press arrow keys)'}
              </div>
              <div className={grabCount > 0 ? 'text-green-600' : 'text-gray-400'}>
                {grabCount > 0 ? '✓' : '○'} {controlMode === 'camera' ? 'Grab detection works (close your fist)' : 'Grab works (press spacebar)'}
              </div>
              <div className={Number(debugInfo.x) < 30 || Number(debugInfo.x) > 70 ? 'text-green-600' : 'text-gray-400'}>
                {Number(debugInfo.x) < 30 || Number(debugInfo.x) > 70 ? '✓' : '○'} Can move to edges
              </div>
            </div>
          </div>
          
          <div className="flex gap-3">
            <button 
              onClick={() => setGameState('start')}
              className="px-5 py-3 rounded-full font-bold shadow-lg bg-gray-400 text-white hover:bg-gray-500"
            >
              ← Back
            </button>
            <button 
              onClick={startGame}
              disabled={controlMode === 'camera' && !handDetected}
              className={`px-6 py-3 rounded-full text-lg font-bold shadow-lg ${
                (controlMode === 'keyboard' || handDetected)
                  ? 'bg-purple-500 text-white hover:bg-purple-600' 
                  : 'bg-gray-300 text-gray-500'
              }`}
            >
              {(controlMode === 'keyboard' || handDetected) ? 'LFGGG' : 'Show your hand...'}
            </button>
          </div>
        </div>
      )}

      {/* GAME OVER */}
      {gameState === 'gameover' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-purple-100/90 z-20">
          <h1 className="text-4xl font-bold text-purple-600 mb-4">wow so you hate me :(</h1>
          <p className="text-purple-500 mb-6">You got {score} answers right!</p>
          <div className="flex gap-4">
            <button onClick={goToCalibration} className="px-6 py-3 bg-gray-400 text-white rounded-full font-bold hover:bg-gray-500">
              🔧 Recalibrate
            </button>
            <button onClick={startGame} className="px-6 py-3 bg-purple-500 text-white rounded-full font-bold hover:bg-purple-600">
              redo redo
            </button>
          </div>
        </div>
      )}

{gameState === 'win' && (
  <div
    className="absolute inset-0 flex flex-col items-center justify-center z-20"
    style={{ background: "rgba(170, 147, 184, 0.9)" }}
  >
    {/* Step 1: Single image */}
    {questionStep === 1 && (
      <div className="flex flex-col items-center">
        {/* REPLACE: public/pre-question.png - image before the question */}
        <img 
          src="/questions2.png" 
          alt="Pre Question"
          style={{ 
            width: '1000px',  // ADJUST: size as needed
            height: 'auto', 
            imageRendering: 'pixelated',
            marginBottom: '-145px'
          }}
        />
        <p 
          className="mt-8 text-xl animate-pulse"
          style={{ color: '#f5e6d3', fontFamily: 'monospace' }}
        >
          Press Enter to continue...
        </p>
      </div>
    )}

    {/* Step 2: Three images (main + yes/no) */}
    {questionStep === 2 && (
      <>
        {/* Main centered image */}
        <div style={{ marginBottom: '-30px' }}>
          <img 
            src="/question.png" 
            alt="Main"
            style={{ 
              width: '1000px',
              height: 'auto', 
              imageRendering: 'pixelated' 
            }}
          />
        </div>
        
        {/* Two smaller images below */}
        <div className="flex gap-8 items-center">
          {/* Left image - YES BUTTON */}
          <img 
            src="/yes.png" 
            alt="Yes"
            onClick={() => setGameState('ending')}
            style={{ 
              width: '150px',
              height: 'auto', 
              imageRendering: 'pixelated',
              cursor: 'pointer'
            }}
            className="hover:scale-110 transition-transform"
          />
          
          {/* Right image - NO (hover only, no click) */}
          <img 
            src="/no.png" 
            alt="No"
            style={{ 
              width: '150px',
              height: 'auto', 
              imageRendering: 'pixelated',
              cursor: 'not-allowed'
            }}
            className="hover:scale-90 hover:opacity-50 transition-all"
          />
        </div>
      </>
    )}
  </div>
)}

{/* ENDING - After clicking yes */}
{gameState === 'ending' && (
  <div
    className="absolute inset-0 flex flex-col items-center justify-center z-20 p-8"
    style={{ background: "rgba(170, 147, 184, 0.95)" }}
  >
    {/* Your custom text - EDIT THIS */}
    <div 
      className="text-center max-w-lg p-8 rounded-2xl"
      style={{ background: 'rgba(255, 255, 255, 0.9)' }}
    >
      <h1 className="text-4xl font-bold mb-6" style={{ color: '#341162' }}>
        YAYYYY :)
      </h1>
      <p className="text-xl mb-4" style={{ color: '#6b5b7a' }}>
        I hope this was fun, I can't wait to see you mi hermosa. Lets celebrate our Valentine's Day the weekend I'm there! Including dinner on: <br /> <br /> <strong> Saturday, Feb 21st at 9:00pm EST </strong><br />
      Attire: Semi Formal <br />
      Food: Pasta+More and Drinky Drinks :)
      </p>
      <p className="text-xl" style={{ color: '#6b5b7a' }}>
        Thank you for saying yes! Can't wait to see my beautiful, smart, sexy, and funny girlfriend &lt;3
      </p>
  </div>
    
    {/* Optional: Play again button */}
    <button 
      onClick={() => setGameState('intro1')}
      className="mt-8 px-8 py-4 bg-purple-500 text-white rounded-full text-xl font-bold hover:bg-purple-600"
    >
      Start Over
    </button>
  </div>
)}

      {/* PAUSED */}
      {gameState === 'paused' && (

        <div
          className="absolute inset-0 flex flex-col items-center justify-center z-20"
          style={{ background: "rgba(170, 147, 184, 0.9)" }}
        >  

          <h1 className="text-4xl font-bold text-white mb-2">Paused</h1>
          <p className="text-white mb-6">Score: {score}/{QUESTIONS.length} • Health: {health}/{SETTINGS.maxHealth}</p>
          <div className="flex flex-col gap-3">
            <button onClick={resumeGame} className="px-8 py-4 bg-green-500 text-white rounded-full text-xl font-bold hover:bg-green-600">
            Resume
            </button>
            <button onClick={goToCalibration} className="px-8 py-4 bg-blue-500 text-white rounded-full text-xl font-bold hover:bg-blue-600">
              Recalibrate
            </button>
            <button onClick={startGame} className="px-8 py-4 bg-orange-500 text-white rounded-full text-xl font-bold hover:bg-orange-600">
              Restart
            </button>
            <button onClick={quitGame} className="px-8 py-4 bg-gray-500 text-white rounded-full text-xl font-bold hover:bg-gray-600">
              Quit to Menu
            </button>
          </div>
          <p className="text-white text-sm mt-4">Press Esc to resume</p>
        </div>
      )}

      {/* GAMEPLAY */}
      {gameState === 'playing' && (
        <>
          {/* ============================================================
              IMAGE #5: HEALTH HEARTS
              Files: public/heart-full.png, public/heart-empty.png
              Native size: 16 x 16 pixels
              Display size: 32 x 32 pixels (2x scale)
              
              TO USE: Replace the emoji span with:
              
              <img 
                src={i < health ? "/heart-full.png" : "/heart-empty.png"}
                alt="Heart"
                style={{ width: '32px', height: '32px', imageRendering: 'pixelated' }}
              />
          ============================================================ */}
          {/* Top bar: Health + Pause */}
          <div className="absolute top-4 left-4 flex items-center gap-3 z-10">
            <button 
              onClick={pauseGame}
              className="w-12 h-12 bg-white/80 rounded-full shadow flex items-center justify-center text-2xl hover:bg-white"
            >
              ⏸️
            </button>
            {Array.from({ length: SETTINGS.maxHealth }).map((_, i) => (
  <img 
    key={i}
    src="/heart.png"
    alt="Heart"
    style={{ 
      width: '64px', 
      height: '64px', 
      imageRendering: 'pixelated',
      opacity: i < health ? 1 : 0.3,
      filter: i < health ? 'none' : 'grayscale(100%)'
    }}
  />
))}
        </div>

          <div className="absolute top-4 left-1/2 transform -translate-x-1/2 bg-white/80 px-4 py-2 rounded-full shadow-lg z-10 max-w-md">
            <p className="font-semibold text-center text-2xl"
              style = {{color : '#341162'}}>
              {QUESTIONS[currentQ]?.question || ''}
            </p>
          </div>

          <div className="absolute top-14 right-44 bg-purple-500 text-white px-3 py-1 rounded-full z-10 text-sm">
            {score}/{QUESTIONS.length}
          </div>

          {showMessage && (
            <div className="absolute top-1/3 left-1/2 transform -translate-x-1/2 bg-white px-6 py-3 rounded-full shadow-xl z-40">
              <p className="text-purple-600 font-bold text-xl">{message}</p>
            </div>
          )}

          {/* Container for falling items - managed via DOM */}
          <div 
            ref={itemsContainerRef}
            className="absolute inset-0 overflow-hidden pointer-events-none"
            style={{ zIndex: 5 }}
          />

          {/* ============================================================
              IMAGE #2 & #3: HAND/CATCHER
              Files: public/hand-open.png, public/hand-closed.png
              Native size: 32 x 32 pixels
              Display size: 64 x 64 pixels (2x scale)
              
              TO USE: Replace the emoji in catcherRef with:
              
              <img 
                src={isGrabbingRef.current ? "/hand-closed.png" : "/hand-open.png"}
                alt="Hand"
                style={{ 
                  width: '64px', 
                  height: '64px',
                  imageRendering: 'pixelated' 
                }}
              />
          ============================================================ */}
    <div
      ref={catcherRef}
      className="absolute bottom-16 z-10"
      style={{ left: '50%', transform: 'translateX(-50%)', willChange: 'left, transform' }}
    >
    <img 
      src="/open-hand.png" 
      alt="Hand"
      style={{ width: '100px', height: 'auto', imageRendering: 'pixelated' }}
    />
    </div>

          <div className="absolute bottom-12 left-0 right-0 h-1 bg-purple-300" />
          
          <div className="absolute bottom-2 left-1/2 transform -translate-x-1/2 text-purple-400 text-xs text-center">
            {controlMode === 'camera' 
              ? 'Move hand • Close fist to catch' 
              : '← → or A/D to move • Space to grab'}
            <span className="text-purple-300"> • Esc to pause</span>
          </div>
        </>
      )}
    </div>
  );
}
