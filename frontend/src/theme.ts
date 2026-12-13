import { createTheme } from '@mui/material/styles';

export const theme = createTheme({
  palette: {
    primary: { main: '#0c6d65', dark: '#09544f', contrastText: '#ffffff' },
    text: { primary: '#1c3032', secondary: '#637478' },
    background: { default: '#f4f6f4', paper: '#ffffff' },
    error: { main: '#b83f45' },
  },
  shape: { borderRadius: 8 },
  typography: {
    fontFamily: 'Inter, ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    button: { textTransform: 'none', fontWeight: 650, letterSpacing: 0 },
  },
  components: {
    MuiButton: { styleOverrides: { root: { boxShadow: 'none', borderRadius: 8, minHeight: 42 } } },
    MuiTextField: { defaultProps: { size: 'small', fullWidth: true } },
    MuiOutlinedInput: { styleOverrides: { root: { background: '#fff', borderRadius: 8 } } },
    MuiToggleButton: { styleOverrides: { root: { textTransform: 'none', fontWeight: 650 } } },
  },
});

