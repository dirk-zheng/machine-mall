import { createContext, useCallback, useContext, useState } from 'react';
import LoginModal from '../components/LoginModal';

const AuthModalContext = createContext(null);

export function AuthModalProvider({ children }) {
  const [modal, setModal] = useState({ open: false, mode: 'login' });
  const openAuthModal = useCallback((mode = 'login') => {
    setModal({ open: true, mode: mode === 'register' ? 'register' : 'login' });
  }, []);
  const closeAuthModal = useCallback(() => {
    setModal((current) => ({ ...current, open: false }));
  }, []);

  return (
    <AuthModalContext.Provider value={{ isAuthModalOpen: modal.open, openAuthModal, closeAuthModal }}>
      {children}
      {modal.open && <LoginModal initialMode={modal.mode} onClose={closeAuthModal} />}
    </AuthModalContext.Provider>
  );
}

export function useAuthModal() {
  const context = useContext(AuthModalContext);
  if (!context) throw new Error('useAuthModal must be used within an AuthModalProvider');
  return context;
}
