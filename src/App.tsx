import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import ScoreOracle from "@/ScoreOracleApp";

const queryClient = new QueryClient();

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ScoreOracle />
    </QueryClientProvider>
  );
}
