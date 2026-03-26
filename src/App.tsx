import React, { useState, useEffect } from 'react';
import { db, auth, signInAnon, signInGoogle } from './firebase';
import { collection, addDoc, serverTimestamp, query, orderBy, getDocs } from 'firebase/firestore';
import { onAuthStateChanged, User as FirebaseUser } from 'firebase/auth';
import { Play, Square, Save, RefreshCw, CheckCircle2, User, Wrench, ShieldAlert, BookOpen, Users, Clock, LogIn, ChevronRight, AlertTriangle, Home, Zap } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import confetti from 'canvas-confetti';

// --- Data Definitions ---
interface Participant {
  id: string;
  company: string;
  name: string;
  title: string;
}

const PARTICIPANTS: Participant[] = [
  { id: 'p1', company: '헬셀', name: '장희준', title: '과장' },
  { id: 'p2', company: '주식회사 리맵', name: '박재규', title: '과장' },
  { id: 'p3', company: '(주)솔빛', name: '김세겸', title: '이사' },
  { id: 'p4', company: '에코로보텍', name: '김형준', title: '대리' }
];

type Difficulty = 'easy' | 'medium' | 'medium-hard' | 'hard';

interface TaskDef {
  id: string;
  name: string;
  difficulty: Difficulty;
}

const TASKS: TaskDef[] = [
  { id: '01', name: '풍향 풍속계', difficulty: 'easy' },
  { id: '02', name: '강우량계', difficulty: 'easy' },
  { id: '04', name: 'RF 안테나 부품', difficulty: 'easy' },
  { id: '06', name: '메인보드 교체', difficulty: 'medium' },
  { id: '07', name: '전기 케이블 포트 보드', difficulty: 'medium' },
  { id: '08', name: 'Dock3 무선 충전 구성', difficulty: 'hard' },
  { id: '09', name: '커버 모듈 (오른쪽)', difficulty: 'medium-hard' },
  { id: '10', name: '백업 배터리', difficulty: 'medium' },
  { id: '11', name: '에어컨 모듈', difficulty: 'medium' },
  { id: '12', name: 'ACDC 모듈', difficulty: 'medium' }
];

const CRITERIA = [
  { id: 'c1', name: '공구 및 장비 숙련도', desc: '정확한 공구 선택 및 사용법 숙지', icon: Wrench },
  { id: 'c2', name: '매뉴얼 절차 준수', desc: '표준 작업 지침에 따른 분해/조립', icon: BookOpen },
  { id: 'c3', name: '부품 및 케이블 취급', desc: '파손 방지 및 커넥터 체결 상태', icon: CheckCircle2 },
  { id: 'c4', name: '문제 해결 능력', desc: '돌발 상황 대처 및 조치', icon: AlertTriangle },
  { id: 'c5', name: '작업 완성도', desc: '시간 내 목표 달성 및 마감 상태', icon: Clock }
];

// --- Types ---
interface Team {
  id: string;
  name: string;
  order: string; // '우선' or '후선'
  members: Participant[];
  tasks: TaskDef[];
}

interface EvaluationState {
  memberScores: { [memberId: string]: { [criteriaId: string]: number } };
  timeSeconds: number;
  isRunning: boolean;
  isSubmitted: boolean;
}

interface ExamSession {
  step: 'intro' | 'assignment' | 'evaluation' | 'leaderboard';
  teams: Team[];
  evaluations: { [teamId: string]: EvaluationState };
  activeTab: string;
  examStartTime: string | null;
  rerollCount: number;
}

// --- Constants ---
const SCORE_OPTIONS = [
  { value: 10, label: '미흡' },
  { value: 12, label: '보통' },
  { value: 14, label: '양호' },
  { value: 19, label: '우수' },
  { value: 20, label: '탁월' }
];

// --- Helper Functions ---
const shuffleArray = <T,>(array: T[]): T[] => {
  const newArr = [...array];
  for (let i = newArr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [newArr[i], newArr[j]] = [newArr[j], newArr[i]];
  }
  return newArr;
};

const generateTeams = (): Team[] => {
  const shuffledParticipants = shuffleArray(PARTICIPANTS);
  
  const teamA: Team = {
    id: 'A',
    name: 'A조',
    order: '우선',
    members: [shuffledParticipants[0], shuffledParticipants[1]],
    tasks: []
  };
  
  const teamB: Team = {
    id: 'B',
    name: 'B조',
    order: '후선',
    members: [shuffledParticipants[2], shuffledParticipants[3]],
    tasks: []
  };

  let validAssignment = false;
  while (!validAssignment) {
    const shuffledTasks = shuffleArray(TASKS);
    const aTasks = [shuffledTasks[0], shuffledTasks[1]];
    const bTasks = [shuffledTasks[2], shuffledTasks[3]];
    
    const aValid = !(aTasks[0].difficulty === 'easy' && aTasks[1].difficulty === 'easy');
    const bValid = !(bTasks[0].difficulty === 'easy' && bTasks[1].difficulty === 'easy');
    
    if (aValid && bValid) {
      teamA.tasks = aTasks;
      teamB.tasks = bTasks;
      validAssignment = true;
    }
  }

  return [teamA, teamB];
};

const formatTime = (seconds: number) => {
  const m = Math.floor(seconds / 60).toString().padStart(2, '0');
  const s = (seconds % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
};

export default function App() {
  const [user, setUser] = useState<FirebaseUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authError, setAuthError] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [evaluatorName, setEvaluatorName] = useState('심우진 과장');
  
  // Custom Modal & Loading States
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [isAssigning, setIsAssigning] = useState(false);
  const [matchingPhase, setMatchingPhase] = useState(0);
  const [randomName, setRandomName] = useState('');
  const [randomTask, setRandomTask] = useState('');

  // Leaderboard State
  const [leaderboardData, setLeaderboardData] = useState<any[]>([]);
  const [isLoadingLeaderboard, setIsLoadingLeaderboard] = useState(false);

  // Load session from localStorage
  const [session, setSession] = useState<ExamSession | null>(() => {
    const saved = localStorage.getItem('dji_exam_session');
    return saved ? JSON.parse(saved) : null;
  });

  // Save session to localStorage on change
  useEffect(() => {
    if (session) {
      localStorage.setItem('dji_exam_session', JSON.stringify(session));
    } else {
      localStorage.removeItem('dji_exam_session');
    }
  }, [session]);

  // Matching Animation Effect
  useEffect(() => {
    if (isAssigning) {
      setMatchingPhase(0);
      const phaseTimer1 = setTimeout(() => setMatchingPhase(1), 2000);
      const phaseTimer2 = setTimeout(() => setMatchingPhase(2), 4000);

      const interval = setInterval(() => {
        const p = PARTICIPANTS[Math.floor(Math.random() * PARTICIPANTS.length)];
        const t = TASKS[Math.floor(Math.random() * TASKS.length)];
        setRandomName(`${p.company} ${p.name} ${p.title}`);
        setRandomTask(t.name);
      }, 80);

      return () => {
        clearTimeout(phaseTimer1);
        clearTimeout(phaseTimer2);
        clearInterval(interval);
      };
    }
  }, [isAssigning]);

  // Auth Effect
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setAuthLoading(false);
    });

    signInAnon().catch((err) => {
      console.warn("Anonymous auth failed, likely not enabled:", err);
    });

    return () => unsubscribe();
  }, []);

  // Timer Effect
  useEffect(() => {
    const interval = setInterval(() => {
      setSession(prev => {
        if (!prev) return prev;
        let updated = false;
        const newEvals = { ...prev.evaluations };
        
        if (newEvals.A.isRunning) {
          newEvals.A = { ...newEvals.A, timeSeconds: newEvals.A.timeSeconds + 1 };
          updated = true;
        }
        if (newEvals.B.isRunning) {
          newEvals.B = { ...newEvals.B, timeSeconds: newEvals.B.timeSeconds + 1 };
          updated = true;
        }
        
        if (updated) {
          return { ...prev, evaluations: newEvals };
        }
        return prev;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, []);

  const handleGoogleLogin = async () => {
    try {
      setAuthError('');
      await signInGoogle();
    } catch (err: any) {
      console.error("Google login failed:", err);
      setAuthError(`로그인 실패: ${err.message}`);
    }
  };

  const requestInitialize = () => {
    if (session) {
      setShowConfirmModal(true);
    } else {
      startAssignmentProcess(false);
    }
  };

  const startAssignmentProcess = (isReroll = false) => {
    if (isReroll && session && session.rerollCount <= 0) return;

    setShowConfirmModal(false);
    setIsAssigning(true);
    
    // Simulate a complex assignment process with a 6s delay (3s for reroll)
    const delay = isReroll ? 3000 : 6000;
    setTimeout(() => {
      const newTeams = generateTeams();
      setSession(prev => ({
        step: 'assignment',
        teams: newTeams,
        evaluations: {
          A: { memberScores: {}, timeSeconds: 0, isRunning: false, isSubmitted: false },
          B: { memberScores: {}, timeSeconds: 0, isRunning: false, isSubmitted: false }
        },
        activeTab: 'A',
        examStartTime: new Date().toISOString(),
        rerollCount: isReroll && prev ? prev.rerollCount - 1 : 3
      }));
      setIsAssigning(false);
      
      // Trigger Confetti
      confetti({
        particleCount: 200,
        spread: 100,
        origin: { y: 0.6 },
        colors: ['#2D8CFF', '#ffffff', '#1A73E8', '#000000']
      });
    }, delay);
  };

  const toggleTimer = (teamId: string) => {
    setSession(prev => {
      if (!prev) return prev;
      const teamEval = prev.evaluations[teamId];
      if (teamEval.isSubmitted) return prev;

      const isRunning = !teamEval.isRunning;
      return {
        ...prev,
        evaluations: {
          ...prev.evaluations,
          [teamId]: { ...teamEval, isRunning }
        }
      };
    });
  };

  const setMemberScore = (teamId: string, memberId: string, criteriaId: string, score: number) => {
    setSession(prev => {
      if (!prev) return prev;
      const teamEval = prev.evaluations[teamId];
      if (teamEval.isSubmitted) return prev;
      
      const currentMemberScores = teamEval.memberScores[memberId] || {};
      return {
        ...prev,
        evaluations: {
          ...prev.evaluations,
          [teamId]: {
            ...teamEval,
            memberScores: {
              ...teamEval.memberScores,
              [memberId]: { ...currentMemberScores, [criteriaId]: score }
            }
          }
        }
      };
    });
  };

  const calculateTotalScore = (teamId: string) => {
    if (!session) return 0;
    const teamEval = session.evaluations[teamId];
    if (!teamEval) return 0;
    
    let total = 0;
    Object.values(teamEval.memberScores).forEach(memberCrit => {
      Object.values(memberCrit).forEach((s: number) => total += s);
    });
    
    return total;
  };

  const submitEvaluation = async (teamId: string) => {
    if (!session) return;
    const team = session.teams.find(t => t.id === teamId);
    const teamEval = session.evaluations[teamId];
    
    if (!team) return;
    
    // Validation: All members must have all criteria scored
    const allMembersScored = team.members.every(m => 
      CRITERIA.every(c => teamEval.memberScores[m.id]?.[c.id])
    );

    if (!allMembersScored) {
      setErrorMsg(`${team.name}의 모든 조원 평가 항목에 점수를 부여해주세요.`);
      return;
    }
    
    if (!auth.currentUser) {
      setErrorMsg('인증되지 않은 사용자입니다. 잠시 후 다시 시도해주세요.');
      return;
    }

    if (teamEval.isRunning) {
      toggleTimer(teamId);
    }

    try {
      const totalScore = calculateTotalScore(teamId);
      
      const payload = {
        teamName: team.name,
        order: team.order,
        examDate: session.examStartTime,
        members: team.members.map(m => ({
          id: m.id,
          name: m.name,
          company: m.company,
          title: m.title,
          scores: teamEval.memberScores[m.id] || {}
        })),
        assignedTasks: team.tasks.map(t => ({
          id: t.id,
          name: t.name
        })),
        totalTimeSeconds: teamEval.timeSeconds,
        totalScore: totalScore,
        createdAt: serverTimestamp(),
        evaluatorUid: auth.currentUser.uid,
        evaluatorName: evaluatorName
      };

      await addDoc(collection(db, 'evaluations'), payload);
      
      setSession(prev => {
        if (!prev) return prev;
        return {
          ...prev,
          evaluations: {
            ...prev.evaluations,
            [teamId]: { ...prev.evaluations[teamId], isSubmitted: true, isRunning: false }
          }
        };
      });
      setErrorMsg('');
      
    } catch (err: any) {
      console.error("Submission error:", err);
      setErrorMsg(`저장 실패: ${err.message}`);
    }
  };

  const fetchLeaderboard = async () => {
    setIsLoadingLeaderboard(true);
    setSession(prev => prev ? { ...prev, step: 'leaderboard' } : { step: 'leaderboard', teams: [], evaluations: {A: { memberScores: {}, timeSeconds: 0, isRunning: false, isSubmitted: false }, B: { memberScores: {}, timeSeconds: 0, isRunning: false, isSubmitted: false }}, activeTab: 'A', examStartTime: '', rerollCount: 3 });
    try {
      const q = query(collection(db, 'evaluations'), orderBy('createdAt', 'desc'));
      const snapshot = await getDocs(q);
      const memberMap: { [key: string]: any } = {};
      
      snapshot.forEach(doc => {
        const data = doc.data();
        if (data.members) {
          data.members.forEach((m: any) => {
            let score = 0;
            if (m.scores) {
              Object.values(m.scores).forEach((s: any) => score += Number(s));
            }
            
            const key = `${m.name}_${m.company}_${data.teamName}`;
            if (!memberMap[key]) {
              memberMap[key] = {
                ...m,
                teamName: data.teamName,
                examDate: data.examDate,
                score1: 0,
                score2: 0,
                totalScore: 0
              };
            }
            
            if (data.evaluatorName?.includes('심우진')) {
              memberMap[key].score1 = score;
            } else if (data.evaluatorName?.includes('권반석')) {
              memberMap[key].score2 = score;
            } else {
              // Fallback if evaluatorName is missing or different
              if (memberMap[key].score1 === 0) memberMap[key].score1 = score;
              else memberMap[key].score2 = score;
            }
            
            memberMap[key].totalScore = memberMap[key].score1 + memberMap[key].score2;
          });
        }
      });
      
      const members = Object.values(memberMap);
      members.sort((a, b) => b.totalScore - a.totalScore);
      setLeaderboardData(members);
    } catch (err) {
      console.error(err);
    } finally {
      setIsLoadingLeaderboard(false);
    }
  };

  // --- Render Functions ---

  if (authLoading) {
    return (
      <div className="min-h-screen bg-[#0a0a0a] flex items-center justify-center">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-[#2D8CFF]"></div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-[#0a0a0a] flex flex-col items-center justify-center p-6 font-sans text-neutral-200">
        <motion.div 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="max-w-md w-full bg-[#141414] p-10 rounded-2xl shadow-2xl border border-[#2a2a2a] text-center"
        >
          <div className="w-20 h-20 bg-[#1a1a1a] rounded-2xl flex items-center justify-center mx-auto mb-6 border border-[#333]">
            <ShieldAlert className="w-10 h-10 text-[#2D8CFF]" />
          </div>
          <h1 className="text-2xl font-bold tracking-widest text-white mb-3 uppercase">Evaluator Login</h1>
          <p className="text-sm text-neutral-500 mb-8">
            평가관 인증이 필요합니다.<br/>
            아래 버튼을 눌러 구글 계정으로 로그인해주세요.
          </p>
          
          {authError && (
            <div className="mb-6 p-3 bg-red-900/20 text-red-400 text-xs rounded-xl border border-red-900/50">
              {authError}
            </div>
          )}

          <button 
            onClick={handleGoogleLogin}
            className="w-full bg-[#1a1a1a] border border-[#333] hover:bg-[#222] text-white py-3 px-6 rounded-xl text-sm font-bold transition-all flex items-center justify-center gap-3"
          >
            <svg className="w-5 h-5" viewBox="0 0 24 24">
              <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/>
              <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
              <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/>
              <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
            </svg>
            Google 계정으로 로그인
          </button>
        </motion.div>
      </div>
    );
  }

  if (isAssigning) {
    return (
      <div className="min-h-screen bg-[#0a0a0a] flex flex-col items-center justify-center p-6 font-sans text-neutral-200 relative overflow-hidden">
        {/* Background Tech Grid */}
        <div className="absolute inset-0 opacity-10" style={{ backgroundImage: 'radial-gradient(#2D8CFF 1px, transparent 1px)', backgroundSize: '40px 40px' }}></div>

        <motion.div
          initial={{ opacity: 0, scale: 0.9 }}
          animate={{ opacity: 1, scale: 1 }}
          className="z-10 flex flex-col items-center w-full max-w-2xl"
        >
          <motion.div
            animate={{ rotate: 360 }}
            transition={{ repeat: Infinity, duration: 2, ease: "linear" }}
            className="w-32 h-32 rounded-full border-4 border-[#1a1a1a] border-t-[#2D8CFF] border-r-[#2D8CFF] mb-12 shadow-[0_0_30px_rgba(45,140,255,0.2)]"
          />

          <div className="h-36 w-full bg-[#141414] border border-[#333] rounded-2xl flex flex-col items-center justify-center p-6 mb-10 relative overflow-hidden shadow-2xl">
            <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-transparent via-[#2D8CFF] to-transparent opacity-50" />

            {matchingPhase === 0 && (
              <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="text-center w-full">
                <div className="text-[#2D8CFF] text-xs font-bold tracking-widest uppercase mb-3">Phase 1: Participant Scanning</div>
                <div className="text-2xl md:text-3xl font-mono font-bold text-white tracking-widest truncate">{randomName}</div>
              </motion.div>
            )}
            {matchingPhase === 1 && (
              <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="text-center w-full">
                <div className="text-[#2D8CFF] text-xs font-bold tracking-widest uppercase mb-3">Phase 2: Task Randomization</div>
                <div className="text-2xl md:text-3xl font-mono font-bold text-white tracking-widest truncate">{randomTask}</div>
              </motion.div>
            )}
            {matchingPhase === 2 && (
              <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="text-center w-full px-8">
                <div className="text-[#2D8CFF] text-xs font-bold tracking-widest uppercase mb-4">Phase 3: Finalizing Teams</div>
                <div className="w-full h-2 bg-[#1a1a1a] rounded-full overflow-hidden">
                  <motion.div
                    initial={{ width: "0%" }}
                    animate={{ width: "100%" }}
                    transition={{ duration: 2, ease: "easeInOut" }}
                    className="h-full bg-[#2D8CFF] shadow-[0_0_15px_#2D8CFF]"
                  />
                </div>
              </motion.div>
            )}
          </div>

          <h2 className="text-2xl font-bold tracking-widest text-white uppercase mb-3">
            {matchingPhase === 0 ? 'Scanning Candidates...' : matchingPhase === 1 ? 'Selecting Tasks...' : 'Matching Teams...'}
          </h2>
          <p className="text-sm text-neutral-500 tracking-widest uppercase">
            DJI Dock 3 실기 평가 자동 배정 시스템 가동 중
          </p>
        </motion.div>
      </div>
    );
  }

  if (!session || session.step === 'intro') {
    return (
      <div className="min-h-screen bg-[#0a0a0a] flex flex-col items-center justify-center p-6 font-sans text-neutral-200 relative">
        
        {/* Custom Confirm Modal */}
        <AnimatePresence>
          {showConfirmModal && (
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 bg-black/80 z-50 flex items-center justify-center p-4"
            >
              <motion.div 
                initial={{ scale: 0.95 }}
                animate={{ scale: 1 }}
                exit={{ scale: 0.95 }}
                className="bg-[#141414] border border-[#333] p-8 rounded-2xl max-w-md w-full text-center shadow-2xl"
              >
                <AlertTriangle className="w-12 h-12 text-red-500 mx-auto mb-4" />
                <h3 className="text-xl font-bold text-white mb-2 tracking-widest uppercase">새로운 평가 시작</h3>
                <p className="text-sm text-neutral-400 mb-8 leading-relaxed">
                  기존에 진행 중이던 평가 데이터가 모두 초기화됩니다.<br/>계속하시겠습니까?
                </p>
                <div className="flex gap-4">
                  <button 
                    onClick={() => setShowConfirmModal(false)} 
                    className="flex-1 py-3 rounded-xl bg-[#1a1a1a] text-white text-sm font-bold hover:bg-[#222] border border-[#333] transition-colors uppercase tracking-widest"
                  >
                    취소
                  </button>
                  <button 
                    onClick={startAssignmentProcess} 
                    className="flex-1 py-3 rounded-xl bg-red-600/20 text-red-500 text-sm font-bold hover:bg-red-600/30 border border-red-900/50 transition-colors uppercase tracking-widest"
                  >
                    초기화 및 시작
                  </button>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        <motion.div 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="max-w-lg w-full bg-[#141414] p-12 rounded-2xl shadow-2xl border border-[#2a2a2a] text-center"
        >
          <div className="w-20 h-20 bg-[#1a1a1a] rounded-2xl flex items-center justify-center mx-auto mb-6 border border-[#333]">
            <CheckCircle2 className="w-10 h-10 text-[#2D8CFF]" />
          </div>
          <h1 className="text-3xl font-bold tracking-widest text-white mb-3 uppercase">DJI Dock 3</h1>
          <p className="text-sm text-neutral-500 mb-10 font-medium tracking-widest uppercase">Practical Exam System</p>
          
          <div className="mb-8 w-full text-left">
            <label className="block text-xs font-bold text-[#2D8CFF] mb-2 uppercase tracking-widest">평가관 선택</label>
            <select 
              value={evaluatorName}
              onChange={(e) => setEvaluatorName(e.target.value)}
              className="w-full bg-[#1a1a1a] border border-[#333] text-white py-4 px-4 rounded-xl focus:outline-none focus:border-[#2D8CFF] transition-colors font-bold"
            >
              <option value="심우진 과장">평가관 1: 심우진 과장</option>
              <option value="권반석 주임">평가관 2: 권반석 주임</option>
            </select>
          </div>

          {session && (
            <div className="mb-8 p-4 bg-[#1a1a1a] border border-[#333] rounded-xl text-left">
              <div className="text-xs text-[#2D8CFF] font-bold uppercase tracking-widest mb-1">Session Active</div>
              <div className="text-sm text-neutral-400">진행 중인 평가 데이터가 있습니다.</div>
            </div>
          )}

          <div className="space-y-4">
            {session && (
              <>
                <button 
                  onClick={() => setSession({ ...session, step: 'evaluation' })}
                  className="w-full bg-[#2D8CFF] hover:bg-[#1A73E8] text-white py-4 px-6 rounded-xl text-sm font-bold transition-all flex items-center justify-center gap-2 uppercase tracking-widest"
                >
                  <Play className="w-5 h-5 fill-current" />
                  평가 이어서 하기
                </button>
                <button 
                  onClick={() => {
                    setSession(prev => {
                      if (!prev) return prev;
                      return {
                        ...prev,
                        evaluations: {
                          A: { memberScores: {}, timeSeconds: 0, isRunning: false, isSubmitted: false },
                          B: { memberScores: {}, timeSeconds: 0, isRunning: false, isSubmitted: false }
                        },
                        step: 'evaluation',
                        activeTab: 'A'
                      };
                    });
                  }}
                  className="w-full bg-[#1a1a1a] border border-[#333] hover:border-[#2D8CFF] hover:text-[#2D8CFF] text-neutral-400 py-4 px-6 rounded-xl text-sm font-bold transition-all flex items-center justify-center gap-2 uppercase tracking-widest"
                >
                  <Users className="w-5 h-5" />
                  현재 조 다른 평가관으로 평가하기
                </button>
              </>
            )}
            <button 
              onClick={requestInitialize}
              className={`w-full ${session ? 'bg-[#1a1a1a] text-neutral-400 hover:text-white border border-[#333]' : 'bg-[#2D8CFF] hover:bg-[#1A73E8] text-white'} py-4 px-6 rounded-xl text-sm font-bold transition-all flex items-center justify-center gap-2 uppercase tracking-widest`}
            >
              {session ? <RefreshCw className="w-5 h-5" /> : <Zap className="w-5 h-5" />}
              {session ? '새로운 평가 시작 (초기화)' : '조 배정 및 평가 시작'}
            </button>
            <button 
              onClick={fetchLeaderboard}
              className="w-full bg-[#1a1a1a] border border-[#333] hover:border-[#2D8CFF] hover:text-[#2D8CFF] text-neutral-400 py-4 px-6 rounded-xl text-sm font-bold transition-all flex items-center justify-center gap-2 uppercase tracking-widest"
            >
              <User className="w-5 h-5" />
              전체 결과 보기
            </button>
          </div>
        </motion.div>
      </div>
    );
  }

  if (session.step === 'leaderboard') {
    return (
      <div className="min-h-screen bg-[#0a0a0a] p-6 md:p-12 font-sans text-neutral-200">
        <div className="max-w-6xl mx-auto">
          <div className="flex justify-between items-center mb-12">
            <div>
              <h2 className="text-4xl font-bold text-white tracking-widest uppercase mb-2">Evaluation Results</h2>
              <p className="text-[#2D8CFF] text-sm font-bold tracking-widest uppercase">전체 평가 결과 및 순위</p>
            </div>
            <button 
              onClick={() => setSession(prev => prev ? { ...prev, step: 'intro' } : null)}
              className="bg-[#1a1a1a] border border-[#333] hover:bg-[#222] text-white py-3 px-6 rounded-xl text-sm font-bold transition-all flex items-center gap-2 uppercase tracking-widest"
            >
              <ChevronRight className="w-5 h-5 rotate-180" />
              메인으로
            </button>
          </div>

          {isLoadingLeaderboard ? (
            <div className="flex justify-center items-center py-20">
              <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-[#2D8CFF]"></div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {leaderboardData.map((m, idx) => (
                <motion.div 
                  key={idx} 
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: idx * 0.1 }}
                  className="bg-[#141414] border border-[#333] rounded-2xl p-6 relative overflow-hidden shadow-xl"
                >
                  {/* Rank Badge */}
                  <div className={`absolute top-0 right-0 w-16 h-16 flex items-center justify-center font-bold text-xl rounded-bl-2xl ${idx === 0 ? 'bg-yellow-500/20 text-yellow-500' : idx === 1 ? 'bg-gray-400/20 text-gray-400' : idx === 2 ? 'bg-amber-700/20 text-amber-600' : 'bg-[#222] text-neutral-500'}`}>
                    {idx + 1}위
                  </div>
                  
                  <div className="flex items-center gap-4 mb-4">
                    <div className="w-16 h-16 rounded-full bg-[#1a1a1a] border-2 border-[#333] flex items-center justify-center">
                      <User className="w-8 h-8 text-neutral-400" />
                    </div>
                    <div>
                      <div className="text-xl font-bold text-white">{m.name} {m.title}</div>
                      <div className="text-sm text-neutral-500">{m.company}</div>
                    </div>
                  </div>
                  
                  <div className="mt-4 pt-4 border-t border-[#333] flex flex-col gap-3">
                    <div className="flex justify-between items-center text-xs text-neutral-400">
                      <div>소속 조: {m.teamName}</div>
                      <div>{new Date(m.examDate).toLocaleDateString()}</div>
                    </div>
                    
                    <div className="grid grid-cols-3 gap-2 text-center bg-[#0a0a0a] rounded-xl p-3 border border-[#222]">
                      <div>
                        <div className="text-[10px] text-neutral-500 uppercase tracking-widest mb-1">평가관 1</div>
                        <div className="font-mono font-bold text-white">{m.score1}</div>
                      </div>
                      <div className="border-l border-r border-[#222]">
                        <div className="text-[10px] text-neutral-500 uppercase tracking-widest mb-1">평가관 2</div>
                        <div className="font-mono font-bold text-white">{m.score2}</div>
                      </div>
                      <div>
                        <div className="text-[10px] text-[#2D8CFF] font-bold uppercase tracking-widest mb-1">합산 총점</div>
                        <div className="font-mono font-bold text-[#2D8CFF]">{m.totalScore}</div>
                      </div>
                    </div>
                  </div>
                </motion.div>
              ))}
              
              {leaderboardData.length === 0 && (
                <div className="col-span-full text-center py-20 text-neutral-500">
                  저장된 평가 결과가 없습니다.
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  if (session.step === 'assignment') {
    return (
      <div className="min-h-screen bg-[#0a0a0a] p-6 md:p-12 font-sans text-neutral-200">
        <div className="max-w-6xl mx-auto">
          <div className="text-center mb-16">
            <h2 className="text-4xl font-bold text-white tracking-widest uppercase mb-4">Assignment Result</h2>
            <p className="text-[#2D8CFF] mt-2 text-sm font-bold tracking-widest uppercase">랜덤 배정 및 과제 할당이 완료되었습니다.</p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-10 mb-16">
            {session.teams.map((team, idx) => (
              <motion.div 
                key={team.id}
                initial={{ opacity: 0, y: 30 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: idx * 0.2, type: 'spring', stiffness: 100 }}
                className="bg-[#141414] rounded-3xl p-10 shadow-2xl border border-[#2a2a2a] relative overflow-hidden"
              >
                <div className="absolute top-0 left-0 w-full h-2 bg-[#2D8CFF]" />
                <div className="flex justify-between items-center mb-10">
                  <h3 className="text-4xl font-bold text-white tracking-widest">{team.name}</h3>
                  <span className={`px-5 py-2 rounded-lg text-sm font-bold tracking-widest uppercase ${team.order === '우선' ? 'bg-[#2D8CFF]/20 text-[#2D8CFF] border border-[#2D8CFF]/30' : 'bg-[#1a1a1a] text-neutral-400 border border-[#333]'}`}>
                    {team.order}
                  </span>
                </div>

                <div className="space-y-10">
                  {/* Assigned Tasks - Made HUGE and readable */}
                  <div className="bg-[#0a0a0a] p-6 rounded-2xl border border-[#333]">
                    <h4 className="text-xs font-bold text-[#2D8CFF] uppercase tracking-widest mb-6 flex items-center gap-2">
                      <Wrench className="w-4 h-4" /> 할당된 실기 과제
                    </h4>
                    <div className="flex flex-col gap-4">
                      {team.tasks.map(t => (
                        <div key={t.id} className="flex items-center gap-4 bg-[#141414] p-4 rounded-xl border border-[#2a2a2a]">
                          <div className="w-12 h-12 bg-[#1a1a1a] rounded-full flex items-center justify-center border border-[#333] shrink-0">
                            <span className="text-[#2D8CFF] font-mono font-bold text-lg">{t.id}</span>
                          </div>
                          <div className="text-2xl font-bold text-white tracking-wide">{t.name}</div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Team Members */}
                  <div>
                    <h4 className="text-xs font-bold text-neutral-500 uppercase tracking-widest mb-4">조원 구성</h4>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      {team.members.map(m => (
                        <div key={m.id} className="flex items-center gap-4 bg-[#1a1a1a] p-4 rounded-xl border border-[#333]">
                          <div className="w-12 h-12 bg-[#222] rounded-full flex items-center justify-center border border-[#444] shrink-0">
                            <User className="w-6 h-6 text-neutral-400" />
                          </div>
                          <div>
                            <div className="font-bold text-white text-base">{m.name} <span className="font-normal text-neutral-500 text-sm">{m.title}</span></div>
                            <div className="text-xs text-neutral-500 mt-1 uppercase tracking-widest">{m.company}</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </motion.div>
            ))}
          </div>

          <div className="flex flex-col sm:flex-row justify-center items-center gap-4">
            {session.rerollCount > 0 && (
              <button 
                onClick={() => startAssignmentProcess(true)}
                className="bg-[#1a1a1a] border border-[#333] hover:border-[#2D8CFF] hover:text-[#2D8CFF] text-neutral-400 py-5 px-8 rounded-2xl text-lg font-bold transition-all flex items-center gap-3 uppercase tracking-widest"
              >
                <RefreshCw className="w-5 h-5" />
                다시 배정하기 ({session.rerollCount}회 남음)
              </button>
            )}
            <button 
              onClick={() => setSession({ ...session, step: 'evaluation' })}
              className="bg-[#2D8CFF] hover:bg-[#1A73E8] text-white py-5 px-12 rounded-2xl text-lg font-bold transition-all shadow-[0_0_30px_rgba(45,140,255,0.3)] flex items-center gap-3 uppercase tracking-widest"
            >
              평가 화면으로 이동
              <ChevronRight className="w-6 h-6" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  // --- Evaluation Screen ---
  const activeTeam = session.teams.find(t => t.id === session.activeTab);
  const evalState = session.evaluations[session.activeTab];

  return (
    <div className="min-h-screen bg-[#0a0a0a] font-sans text-neutral-200 pb-20">
      {/* Header */}
      <header className="bg-[#141414] border-b border-[#2a2a2a] sticky top-0 z-50">
        <div className="max-w-7xl mx-auto px-6 h-20 flex items-center justify-between">
          <div className="flex items-center gap-6">
            <button 
              onClick={() => setSession({ ...session, step: 'intro' })}
              className="p-2 hover:bg-[#222] rounded-lg transition-colors text-neutral-400 hover:text-white"
              title="메인으로 이동 (저장됨)"
            >
              <Home className="w-5 h-5" />
            </button>
            <div>
              <h1 className="text-xl font-bold tracking-widest text-white uppercase">DJI Dock 3</h1>
              <p className="text-[#2D8CFF] text-xs font-bold tracking-widest uppercase mt-0.5">Evaluation Dashboard</p>
            </div>
          </div>
          <div className="text-right hidden md:block">
            <div className="text-xs text-neutral-500 uppercase tracking-widest">Date: {session.examStartTime ? new Date(session.examStartTime).toLocaleDateString() : ''}</div>
            <div className="text-xs text-neutral-500 uppercase tracking-widest mt-1">Evaluator: {user?.displayName || user?.email || 'Admin'}</div>
          </div>
        </div>
        
        {/* Tabs */}
        <div className="max-w-7xl mx-auto px-6 flex gap-6 mt-2">
          {session.teams.map(team => (
            <button
              key={team.id}
              onClick={() => setSession({ ...session, activeTab: team.id })}
              className={`pb-4 px-2 font-bold text-sm uppercase tracking-widest transition-colors border-b-2 ${
                session.activeTab === team.id 
                  ? 'border-[#2D8CFF] text-[#2D8CFF]' 
                  : 'border-transparent text-neutral-500 hover:text-neutral-300'
              }`}
            >
              {team.name} ({team.order})
            </button>
          ))}
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-6 py-8">
        {/* Exam Info Mobile */}
        <div className="md:hidden mb-6 p-4 bg-[#141414] border border-[#2a2a2a] rounded-xl flex justify-between items-center">
          <div className="text-xs text-neutral-500 uppercase tracking-widest">Date: {session.examStartTime ? new Date(session.examStartTime).toLocaleDateString() : ''}</div>
          <div className="text-xs text-neutral-500 uppercase tracking-widest">Evaluator: {user?.displayName || 'Admin'}</div>
        </div>

        {errorMsg && (
          <div className="mb-8 p-4 bg-red-900/20 border border-red-900/50 rounded-xl text-red-400 text-sm font-bold flex items-center gap-2">
            <AlertTriangle className="w-5 h-5" />
            {errorMsg}
          </div>
        )}

        {activeTeam && evalState && (
          <AnimatePresence mode="wait">
            <motion.div
              key={activeTeam.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="space-y-8"
            >
              {/* Timer & Status Card */}
              <div className="bg-[#141414] rounded-2xl p-6 shadow-xl border border-[#2a2a2a] flex flex-col md:flex-row justify-between items-center gap-6">
                <div className="flex items-center gap-5">
                  <div className={`w-14 h-14 rounded-xl flex items-center justify-center border ${evalState.isSubmitted ? 'bg-green-900/20 text-green-500 border-green-900/50' : 'bg-[#1a1a1a] text-[#2D8CFF] border-[#333]'}`}>
                    {evalState.isSubmitted ? <CheckCircle2 className="w-6 h-6" /> : <Clock className="w-6 h-6" />}
                  </div>
                  <div>
                    <h2 className="text-2xl font-bold tracking-widest text-white uppercase">{activeTeam.name}</h2>
                    <p className="text-neutral-500 text-sm font-medium mt-1">개인별 점수를 하단에서 평가해주세요.</p>
                  </div>
                </div>

                <div className="flex items-center gap-6 bg-[#0a0a0a] p-4 rounded-xl border border-[#222] w-full md:w-auto justify-between">
                  <div className="text-4xl font-mono font-bold tracking-widest text-white">
                    {formatTime(evalState.timeSeconds)}
                  </div>
                  {!evalState.isSubmitted && (
                    <button 
                      onClick={() => toggleTimer(activeTeam.id)}
                      className={`px-6 py-3 rounded-lg text-xs font-bold uppercase tracking-widest flex items-center gap-2 transition-all ${
                        evalState.isRunning 
                          ? 'bg-red-900/20 text-red-500 hover:bg-red-900/40 border border-red-900/50' 
                          : 'bg-[#2D8CFF] text-white hover:bg-[#1A73E8]'
                      }`}
                    >
                      {evalState.isRunning ? (
                        <><Square className="w-4 h-4 fill-current" /> 정지</>
                      ) : (
                        <><Play className="w-4 h-4 fill-current" /> 시작</>
                      )}
                    </button>
                  )}
                </div>
              </div>

              {/* Assigned Tasks Context - Made Larger */}
              <div className="bg-[#141414] rounded-2xl p-8 shadow-xl border border-[#2D8CFF]/30">
                <h3 className="text-sm font-bold text-[#2D8CFF] uppercase tracking-widest mb-6 flex items-center gap-2">
                  <Wrench className="w-5 h-5" /> 할당된 실기 과제
                </h3>
                <div className="flex flex-col md:flex-row gap-6">
                  {activeTeam.tasks.map(t => (
                    <div key={t.id} className="flex-1 bg-[#0a0a0a] border border-[#333] p-6 rounded-xl flex items-center gap-5">
                      <div className="w-14 h-14 bg-[#1a1a1a] rounded-full flex items-center justify-center border border-[#333] shrink-0">
                        <span className="text-[#2D8CFF] font-mono font-bold text-xl">{t.id}</span>
                      </div>
                      <div className="text-2xl font-bold text-white tracking-wide">{t.name}</div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Individual Evaluation */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
                {activeTeam.members.map(member => (
                  <div key={member.id} className="bg-[#141414] rounded-2xl p-8 shadow-xl border border-[#2a2a2a]">
                    <div className="flex items-center gap-4 mb-8 pb-6 border-b border-[#2a2a2a]">
                      <div className="w-12 h-12 bg-[#1a1a1a] border border-[#333] rounded-full flex items-center justify-center">
                        <User className="w-5 h-5 text-neutral-400" />
                      </div>
                      <div>
                        <h3 className="text-lg font-bold text-white tracking-widest">{member.name} <span className="text-sm font-normal text-neutral-500">{member.title}</span></h3>
                        <p className="text-xs text-neutral-500 mt-1 uppercase tracking-widest">{member.company}</p>
                      </div>
                      <div className="ml-auto text-right">
                        <div className="text-xs text-neutral-500 uppercase tracking-widest mb-1">개인 총점</div>
                        <div className="flex items-baseline gap-1">
                          <div className="text-3xl font-mono font-bold text-[#2D8CFF]">
                            {Object.values(evalState.memberScores[member.id] || {}).reduce((a: number, b: number) => a + b, 0)}
                          </div>
                          <div className="text-sm text-neutral-500 uppercase tracking-widest">/ 100</div>
                        </div>
                      </div>
                    </div>

                    <div className="space-y-8">
                      {CRITERIA.map(criteria => {
                        const Icon = criteria.icon;
                        const currentScore = evalState.memberScores[member.id]?.[criteria.id];
                        
                        return (
                          <div key={criteria.id} className="flex flex-col gap-4">
                            <div className="flex justify-between items-start">
                              <div>
                                <div className="font-bold text-neutral-200 flex items-center gap-2 text-sm">
                                  <Icon className="w-4 h-4 text-[#2D8CFF]" />
                                  {criteria.name}
                                </div>
                                <div className="text-xs text-neutral-500 mt-1.5">{criteria.desc}</div>
                              </div>
                            </div>
                            <div className="flex gap-2 mt-3">
                              {SCORE_OPTIONS.map(opt => {
                                const isSelected = currentScore === opt.value;
                                return (
                                  <button
                                    key={opt.value}
                                    disabled={evalState.isSubmitted}
                                    onClick={() => setMemberScore(activeTeam.id, member.id, criteria.id, opt.value)}
                                    className={`
                                      flex-1 py-4 rounded-xl border-2 transition-all duration-200 flex items-center justify-center
                                      ${isSelected 
                                        ? 'bg-[#2D8CFF]/20 border-[#2D8CFF] text-[#2D8CFF] shadow-[0_0_15px_rgba(45,140,255,0.3)]' 
                                        : 'bg-[#1a1a1a] border-[#333] text-neutral-500 hover:border-[#444] hover:bg-[#222]'}
                                      ${evalState.isSubmitted ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}
                                    `}
                                  >
                                    <span className="text-sm font-bold uppercase tracking-wider">{opt.label}</span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>

              {/* Submit Button */}
              <div className="flex justify-end pt-4">
                {!evalState.isSubmitted ? (
                  <button
                    onClick={() => submitEvaluation(activeTeam.id)}
                    className="bg-[#2D8CFF] hover:bg-[#1A73E8] text-white px-8 py-4 rounded-xl text-sm font-bold transition-all shadow-xl flex items-center gap-3 uppercase tracking-widest"
                  >
                    <Save className="w-5 h-5" />
                    {activeTeam.name} 평가 완료 및 저장
                  </button>
                ) : (
                  <div className="bg-green-900/20 text-green-500 px-8 py-4 rounded-xl text-sm font-bold flex items-center gap-3 border border-green-900/50 uppercase tracking-widest">
                    <CheckCircle2 className="w-5 h-5" />
                    저장 완료
                  </div>
                )}
              </div>

            </motion.div>
          </AnimatePresence>
        )}
      </main>
    </div>
  );
}
