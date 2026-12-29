import { BrowserRouter, Navigate, Routes, Route } from "react-router-dom";
import { AppProvider } from "./context/AppContext";
import { LocaleHtmlSync } from "./components/LocaleHtmlSync";
import { Layout } from "./components/Layout";
import { CoachHome } from "./components/CoachHome";
import { StudyCycle } from "./components/StudyCycle";
import { PersonalPatterns } from "./components/PersonalPatterns";
import { ContextsView } from "./components/ContextsView";
import { StrategyView } from "./components/StrategyView";
import { CalcHome, CalcSessionView } from "./components/CalcView";
import { AnnotateHome, AnnotateGame } from "./components/AnnotateView";
import { ExamHome, ExamSessionView } from "./components/ExamView";
import { LessonView } from "./components/LessonView";
import { OpeningsView } from "./components/OpeningsView";
import { PersonalPractice } from "./components/PersonalPractice";
import { DirectPractice } from "./components/DirectPractice";
import { CoachSession } from "./components/CoachSession";
import { MicroLesson } from "./components/MicroLesson";
import { TrainingBoard } from "./components/TrainingBoard";
import { ProfileView } from "./components/ProfileView";
import { TransferView } from "./components/TransferView";
import { DefenseLab } from "./components/DefenseLab";
import { ImportHub } from "./components/ImportHub";
import { ManualImport } from "./components/ManualImport";
import { ScoresheetImport } from "./components/ScoresheetImport";
import { GamesLibrary } from "./components/GamesLibrary";
import { GameDetail } from "./components/GameDetail";
import { SparringView } from "./components/SparringView";
import { DailyHome } from "./components/DailyHome";
import { DailySessionView } from "./components/DailySessionView";
import { GameReview, ReviewList } from "./components/GameReview";
import { PilotGate } from "./components/PilotGate";
import { FirstFinding } from "./components/FirstFinding";

export default function App() {
  return (
    <AppProvider>
      <LocaleHtmlSync />
      <PilotGate>
      <BrowserRouter>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<Navigate to="/daily" replace />} />
            <Route path="practice" element={<Navigate to="/daily#more" replace />} />
            <Route path="first" element={<FirstFinding />} />
            <Route path="daily" element={<DailyHome />} />
            <Route path="daily/session/:sessionId" element={<DailySessionView />} />
            <Route path="review" element={<ReviewList />} />
            <Route path="review/:gameId" element={<GameReview />} />
            <Route path="coach" element={<CoachHome />} />
            <Route path="plan" element={<StudyCycle />} />
            <Route path="patterns" element={<PersonalPatterns />} />
            <Route path="openings" element={<OpeningsView />} />
            <Route path="contexts" element={<ContextsView />} />
            <Route path="strategy" element={<StrategyView />} />
            <Route path="calc" element={<CalcHome />} />
            <Route path="calc/:sessionId" element={<CalcSessionView />} />
            <Route path="annotate" element={<AnnotateHome />} />
            <Route path="annotate/:gameId" element={<AnnotateGame />} />
            <Route path="lessons/:lessonId" element={<LessonView />} />
            <Route path="exam" element={<ExamHome />} />
            <Route path="exam/:sessionId" element={<ExamSessionView />} />
            <Route path="practice/:exerciseId" element={<PersonalPractice />} />
            <Route path="coach/session/:sessionId?" element={<CoachSession />} />
            {/* Old pre-pilot page with one fixed player's data; its validation card now lives in Progreso. */}
            <Route path="dashboard" element={<Navigate to="/profile" replace />} />
            <Route path="lesson" element={<MicroLesson />} />
            <Route path="train" element={<DirectPractice />} />
            <Route path="train/guided" element={<TrainingBoard />} />
            <Route path="sparring" element={<SparringView />} />
            <Route path="profile" element={<ProfileView />} />
            <Route path="transfer" element={<TransferView />} />
            <Route path="defense" element={<DefenseLab />} />
            <Route path="import" element={<ImportHub />} />
            <Route path="import/manual" element={<ManualImport />} />
            <Route path="import/scoresheet" element={<ScoresheetImport />} />
            <Route path="import/scoresheet/:draftId" element={<ScoresheetImport />} />
            <Route path="games" element={<GamesLibrary />} />
            <Route path="games/:id" element={<GameDetail />} />
          </Route>
        </Routes>
      </BrowserRouter>
      </PilotGate>
    </AppProvider>
  );
}
