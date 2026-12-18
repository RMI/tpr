import React from "react";
import { Link } from "react-router";
import { Mail } from "lucide-react";
import Colophon from "../components/Colophon";

const Footer: React.FC = () => {
  return (
    <footer className="bg-bluespruce border-t border-basalt mt-auto">
      <div className="container mx-auto px-step-3 py-step-5">
        <div className="flex flex-col md:flex-row justify-between items-center">
          <div className="flex items-center mb-step-3 md:mb-0">
            <img
              src="/RMILogo-white.svg"
              alt="RMI logo"
              className="h-6 w-auto mr-step-1"
            />
            <span className="text-body-compact-01 text-white">
              Transition Pathways Repository
            </span>
          </div>

          <div className="flex flex-col sm:flex-row items-center gap-y-step-1 sm:gap-y-0">
            <Link
              to="/legal"
              className="text-body-compact-01 text-white hover:text-energy transition-colors duration-200 sm:mr-step-4"
            >
              Legal
            </Link>
            <a
              href="mailto:tomwhite+tpr@rmi.org"
              className="flex items-center text-body-compact-01 text-white hover:text-energy transition-colors duration-200"
            >
              <Mail
                size={16}
                className="mr-micro-2"
              />
              Give Feedback
            </a>
          </div>
        </div>

        <div className="mt-step-3 pt-step-3 border-t border-basalt text-center">
          <Colophon
            className="inline-block text-legal-01 text-white"
            trigger={`© ${new Date().getFullYear()} RMI. All rights reserved.`}
          />
        </div>
      </div>
    </footer>
  );
};

export default Footer;
