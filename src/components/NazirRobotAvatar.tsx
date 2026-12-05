import React from 'react';

export type NazirRobotMood = 'idle' | 'wave' | 'point' | 'jump' | 'think';

interface NazirRobotAvatarProps {
  mood?: NazirRobotMood;
  pointDirection?: 'left' | 'right' | 'up';
  size?: number;
  className?: string;
}

export const NazirRobotAvatar: React.FC<NazirRobotAvatarProps> = ({
  mood = 'idle',
  pointDirection = 'left',
  size = 64,
  className = '',
}) => {
  const isJumping = mood === 'jump';
  const isWaving = mood === 'wave';
  const isPointing = mood === 'point';
  const isThinking = mood === 'think';

  const pointerRotation =
    pointDirection === 'up' ? -135 : pointDirection === 'right' ? -45 : 70;

  return (
    <div
      className={`relative inline-flex items-center justify-center select-none ${className}`}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <style>{`
        @keyframes nazirFloat {
          0%, 100% { transform: translateY(0px); }
          50% { transform: translateY(-4px); }
        }
        @keyframes nazirJump {
          0%, 100% { transform: translateY(0px) scaleY(1); }
          25% { transform: translateY(2px) scaleY(0.94); }
          55% { transform: translateY(-11px) scaleY(1.04); }
          80% { transform: translateY(0px) scaleY(0.97); }
        }
        @keyframes nazirBlink {
          0%, 92%, 100% { transform: scaleY(1); }
          96% { transform: scaleY(0.12); }
        }
        @keyframes nazirWaveArm {
          0%, 100% { transform: rotate(-18deg); }
          50% { transform: rotate(-52deg); }
        }
        @keyframes nazirAntennaPulse {
          0%, 100% { opacity: 0.7; transform: scale(1); }
          50% { opacity: 1; transform: scale(1.22); }
        }
        @keyframes nazirShadowPulse {
          0%, 100% { transform: scaleX(1); opacity: 0.25; }
          50% { transform: scaleX(0.82); opacity: 0.14; }
        }
        .nazir-body-float {
          animation: nazirFloat 2.8s ease-in-out infinite;
        }
        .nazir-body-jump {
          animation: nazirJump 0.9s cubic-bezier(0.22, 1, 0.36, 1) infinite;
        }
        .nazir-eye-blink {
          transform-box: fill-box;
          transform-origin: center;
          animation: nazirBlink 4.4s ease-in-out infinite;
        }
        .nazir-arm-wave {
          transform-box: fill-box;
          transform-origin: 90% 15%;
          animation: nazirWaveArm 0.75s ease-in-out infinite;
        }
        .nazir-antenna-glow {
          transform-box: fill-box;
          transform-origin: center;
          animation: nazirAntennaPulse 1.8s ease-in-out infinite;
        }
        .nazir-shadow-pulse {
          transform-box: fill-box;
          transform-origin: center;
          animation: nazirShadowPulse 2.8s ease-in-out infinite;
        }
        @media (prefers-reduced-motion: reduce) {
          .nazir-body-float,
          .nazir-body-jump,
          .nazir-eye-blink,
          .nazir-arm-wave,
          .nazir-antenna-glow,
          .nazir-shadow-pulse {
            animation: none !important;
          }
        }
      `}</style>

      <svg
        viewBox="0 0 120 128"
        width={size}
        height={size}
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="overflow-visible drop-shadow-[0_6px_14px_rgba(11,31,58,0.22)]"
      >
        <defs>
          <linearGradient id="nazirShellGrad" x1="20" y1="24" x2="100" y2="108" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FFFFFF" />
            <stop offset="55%" stopColor="#E2E8F0" />
            <stop offset="100%" stopColor="#CBD5E1" />
          </linearGradient>
          <linearGradient id="nazirNavyGrad" x1="26" y1="30" x2="94" y2="102" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#13335F" />
            <stop offset="100%" stopColor="#0B1F3A" />
          </linearGradient>
          <linearGradient id="nazirGoldGrad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#F5C443" />
            <stop offset="100%" stopColor="#C59B27" />
          </linearGradient>
        </defs>

        {/* Ground Shadow */}
        <ellipse
          cx="60"
          cy="119"
          rx="27"
          ry="5.5"
          fill="#0B1F3A"
          className="nazir-shadow-pulse"
        />

        {/* Animated Chassis Group */}
        <g className={isJumping ? 'nazir-body-jump' : 'nazir-body-float'}>
          {/* Antenna */}
          <rect x="57.5" y="11" width="5" height="13" rx="2.5" fill="#0B1F3A" />
          <circle
            cx="60"
            cy="9"
            r="6.2"
            fill={isThinking ? '#38BDF8' : 'url(#nazirGoldGrad)'}
            stroke="#0B1F3A"
            strokeWidth="2"
            className="nazir-antenna-glow"
          />

          {/* Left Arm (viewer left — waves or points) */}
          <g
            className={isWaving ? 'nazir-arm-wave' : ''}
            style={
              !isWaving
                ? {
                    transform: isPointing
                      ? `rotate(${pointerRotation}deg)`
                      : 'rotate(8deg)',
                    transformOrigin: '29px 71px',
                    transition: 'transform 280ms cubic-bezier(0.22, 1, 0.36, 1)',
                  }
                : undefined
            }
          >
            <rect
              x="12"
              y="67"
              width="17"
              height="10"
              rx="5"
              fill="url(#nazirNavyGrad)"
              stroke="#0B1F3A"
              strokeWidth="1.5"
            />
            <circle cx="13" cy="72" r="5.5" fill="url(#nazirGoldGrad)" stroke="#0B1F3A" strokeWidth="1.5" />
          </g>

          {/* Right Arm (viewer right) */}
          <g
            style={{
              transform: isJumping ? 'rotate(-36deg)' : 'rotate(-8deg)',
              transformOrigin: '91px 71px',
              transition: 'transform 280ms cubic-bezier(0.22, 1, 0.36, 1)',
            }}
          >
            <rect
              x="91"
              y="67"
              width="17"
              height="10"
              rx="5"
              fill="url(#nazirNavyGrad)"
              stroke="#0B1F3A"
              strokeWidth="1.5"
            />
            <circle cx="107" cy="72" r="5.5" fill="url(#nazirGoldGrad)" stroke="#0B1F3A" strokeWidth="1.5" />
          </g>

          {/* Ear Audio Nodes */}
          <rect x="21" y="37" width="8" height="16" rx="4" fill="url(#nazirGoldGrad)" stroke="#0B1F3A" strokeWidth="1.8" />
          <rect x="91" y="37" width="8" height="16" rx="4" fill="url(#nazirGoldGrad)" stroke="#0B1F3A" strokeWidth="1.8" />

          {/* Head Shell */}
          <rect
            x="27"
            y="22"
            width="66"
            height="43"
            rx="18"
            fill="url(#nazirShellGrad)"
            stroke="#0B1F3A"
            strokeWidth="2.5"
          />

          {/* Visor Faceplate */}
          <rect x="34" y="29" width="52" height="28" rx="11" fill="url(#nazirNavyGrad)" />

          {/* Animated LED Eyes */}
          <g className="nazir-eye-blink">
            {isJumping ? (
              <>
                <path
                  d="M42 44 Q47 38 52 44"
                  stroke="#F5C443"
                  strokeWidth="3.4"
                  strokeLinecap="round"
                />
                <path
                  d="M68 44 Q73 38 78 44"
                  stroke="#F5C443"
                  strokeWidth="3.4"
                  strokeLinecap="round"
                />
              </>
            ) : (
              <>
                <rect
                  x={isPointing && pointDirection === 'left' ? 40 : 42}
                  y="37"
                  width="9.5"
                  height="11.5"
                  rx="4.75"
                  fill={isThinking ? '#38BDF8' : '#F5C443'}
                />
                <rect
                  x={isPointing && pointDirection === 'left' ? 66 : 68.5}
                  y="37"
                  width="9.5"
                  height="11.5"
                  rx="4.75"
                  fill={isThinking ? '#38BDF8' : '#F5C443'}
                />
                <circle cx={isPointing && pointDirection === 'left' ? 43.5 : 45.5} cy="40.5" r="2" fill="#FFFFFF" />
                <circle cx={isPointing && pointDirection === 'left' ? 69.5 : 72} cy="40.5" r="2" fill="#FFFFFF" />
              </>
            )}
          </g>

          {/* Subtle Smile LED */}
          <path
            d={isThinking ? 'M54 52 H66' : 'M53 50.5 Q60 55 67 50.5'}
            stroke="#38BDF8"
            strokeWidth="2.2"
            strokeLinecap="round"
          />

          {/* Neck Connector */}
          <rect x="52" y="64" width="16" height="5" rx="2" fill="#0B1F3A" />

          {/* Torso */}
          <rect
            x="33"
            y="67"
            width="54"
            height="36"
            rx="15"
            fill="url(#nazirShellGrad)"
            stroke="#0B1F3A"
            strokeWidth="2.5"
          />

          {/* Chest Shield Crest */}
          <rect x="41" y="74" width="38" height="21" rx="8" fill="url(#nazirNavyGrad)" />
          <circle cx="52" cy="84.5" r="4.2" fill="url(#nazirGoldGrad)" />
          <rect x="60" y="81.5" width="13" height="2.4" rx="1.2" fill="#E2E8F0" />
          <rect x="60" y="86" width="9" height="2.4" rx="1.2" fill="#38BDF8" />

          {/* Hover Thrusters / Feet */}
          <rect x="41" y="102" width="13" height="8" rx="4" fill="#0B1F3A" />
          <rect x="66" y="102" width="13" height="8" rx="4" fill="#0B1F3A" />
          <ellipse cx="47.5" cy="111.5" rx="5" ry="2" fill="#F5C443" opacity="0.85" />
          <ellipse cx="72.5" cy="111.5" rx="5" ry="2" fill="#F5C443" opacity="0.85" />
        </g>
      </svg>
    </div>
  );
};
