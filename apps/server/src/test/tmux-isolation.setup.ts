// Tests start and kill their own tmux servers under a private TMUX_TMPDIR.
// An inherited TMUX points tmux at the caller's server instead, so a test's
// kill-server would end the terminal that runs the suite.
delete process.env.TMUX;
delete process.env.TMUX_PANE;
